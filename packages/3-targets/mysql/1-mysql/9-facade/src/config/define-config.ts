import type {
  CapabilityMixin,
  ContractConfig,
  FormatterConfig,
  PrismaConfig,
} from '@internal/config/config-types';
import {
  defineConfig as coreDefineConfig,
  defaultContractOutputPath,
} from '@internal/config/config-types';
import {
  besideTheContractPath,
  contractNeitherPathNorEntry,
  inDefineContract,
  isOtherTypescriptExtension,
  typescriptContractEntryWithCapabilities,
  typescriptContractNotTs,
  warnWhenNoConnectionCapability,
} from '@internal/family-sql/contract-entry';
import type { TargetPackRef } from '@internal/framework-components/components';
import type { ControlExtensionDescriptor } from '@internal/framework-components/control';
import type { RequiredCapabilities } from '@internal/sql-contract/capability-providers';
import {
  capabilitiesBlockMissing,
  requiredCapabilitiesBesideSchemaFor,
} from '@internal/sql-contract/required-capabilities';
import { prismaContract } from '@internal/sql-contract-psl/provider';
import { typescriptContractFromPath } from '@internal/sql-contract-ts/config-types';
import { MYSQL_ENUM_CODEC_ID, MYSQL_INT_CODEC_ID } from '@internal/target-mysql/codec-ids';
import mysqlPackRef from '@internal/target-mysql/pack';
import { mysqlCreateNamespace } from '@internal/target-mysql/types';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { extname, join } from 'pathe';
import { capabilityMixins } from '../contract/capability-mixins';
import {
  driverCapabilityList,
  requiredCapabilityLists,
} from '../contract/required-capability-lists';
import {
  configModule,
  contractBuilderModule,
  contractTypesModule,
  controlComponents,
  migrationModule,
} from './components';

/**
 * A contract entry of a MySQL config: a Prisma schema (`.prisma` or a glob) lists the capabilities it requires in a `capabilities` block, or here, in `requiredCapabilities`, but not in both; a TypeScript contract (`.ts`) lists them in `defineContract`, so its entry takes none.
 */
export type MysqlContractEntry<Path extends string = string> = {
  readonly path: Path;
} & (Path extends `${string}.ts`
  ? { readonly requiredCapabilities?: never }
  : { readonly requiredCapabilities?: RequiredCapabilities });

/** The options of the `defineConfig` of MySQL, or of a target that extends it. */
export interface MysqlConfigOptions<
  TargetId extends string = 'mysql',
  Path extends string = string,
> {
  /** A contract's path, or a contract entry: a Prisma schema lists the capabilities the contract requires in a `capabilities` block, or in its entry. */
  readonly contract: string | MysqlContractEntry<Path>;
  readonly output?: string;
  readonly db?: {
    readonly connection?: string;
    /** Whether commands that change the database store each migration's contract in it. Unset, where the target can store them. */
    readonly ledgerContracts?: boolean;
  };
  readonly extensions?: readonly ControlExtensionDescriptor<'sql', TargetId>[];
  readonly migrations?: {
    readonly dir?: string;
  };
  readonly formatter?: FormatterConfig;
}

/** The components of MySQL, or of a target that extends it, that its `prisma.config.ts` wires together. The target and adapter are the ones the target package hands on, with their type declarations restated. */
export interface MysqlConfigComponents<TargetId extends string> {
  readonly pack: TargetPackRef<'sql', TargetId>;
  readonly family: PrismaConfig<'sql', TargetId>['family'];
  readonly target: PrismaConfig<'sql', TargetId>['target'];
  readonly adapter: PrismaConfig<'sql', TargetId>['adapter'];
  readonly driver: NonNullable<PrismaConfig<'sql', TargetId>['driver']>;
  /** The module a generated `contract.d.ts` imports the contract types from. */
  readonly typesModule: string;
  /** The module a generated `migration.ts` imports the migration helpers from. */
  readonly migrationModule: string;
  /** The module a TypeScript contract for this target imports `defineContract` from, which the error for a contract built for another target names. */
  readonly contractBuilderModule: string;
  /** The module the config imports the lists of capabilities from, which the refusal of a Prisma schema without its list names. */
  readonly configModule: string;
  /** The names `configModule` exports the newest version's list and the driver's list under, such as `['mysql8_4', 'mysqlDriver']`, which the refusal of a Prisma schema without its list shows. */
  readonly requiredCapabilityLists: readonly string[];
  /** The name `configModule` and `contractBuilderModule` export the driver's list under, such as `'mysqlDriver'`, which the warning of a contract that requires no connection capability tells the author to include. */
  readonly driverCapabilityList: string;
  /** The lists `configModule` exports, supplied as mixins a Prisma schema's `capabilities` block includes. It supplies every list `requiredCapabilityLists` and `driverCapabilityList` name. */
  readonly capabilityMixins: readonly CapabilityMixin[];
}

/** The `defineConfig` of MySQL, or of a target that extends it. */
export type MysqlDefineConfig<TargetId extends string> = <const Path extends string>(
  options: MysqlConfigOptions<TargetId, Path>,
) => PrismaConfig<'sql', TargetId>;

interface UntypedEntry {
  readonly path: string;
  readonly requiredCapabilities?: unknown;
}

function contractEntryOf(contract: unknown, lists: readonly string[]): UntypedEntry {
  if (typeof contract === 'string') return { path: contract };
  if (typeof contract === 'object' && contract !== null && Object.hasOwn(contract, 'path')) {
    const entry = blindCast<UntypedEntry, 'an object with a path is a contract entry'>(contract);
    if (typeof entry.path === 'string') return entry;
  }
  throw contractNeitherPathNorEntry(contract, lists);
}

function contractOutput(path: string, output: string | undefined): string {
  return output !== undefined ? join(output, 'contract.json') : defaultContractOutputPath(path);
}

function buildConfig<TargetId extends string>(
  components: MysqlConfigComponents<TargetId>,
  options: Pick<MysqlConfigOptions<TargetId>, 'migrations' | 'db' | 'formatter'>,
  extensions: readonly ControlExtensionDescriptor<'sql', TargetId>[],
  contract: ContractConfig,
): PrismaConfig<'sql', TargetId> {
  return coreDefineConfig({
    family: components.family,
    target: components.target,
    adapter: components.adapter,
    driver: components.driver,
    extensions,
    contract: { ...contract, typesModule: components.typesModule },
    migrations: { ...options.migrations, module: components.migrationModule },
    ...ifDefined('db', options.db),
    ...ifDefined('formatter', options.formatter),
  });
}

/**
 * The `defineConfig` of MySQL, or of a target that extends it, built from that target's components. The contract is a TypeScript contract in a `.ts` file, or a Prisma schema: a `.prisma` file or a glob. A schema that lists its capabilities neither in a `capabilities` block nor in its entry is refused when the contract is loaded. An `enum` block of text members is typed as a native MySQL enum, and one of integer members as `int`.
 */
export function createMysqlDefineConfig<TargetId extends string>(
  components: MysqlConfigComponents<TargetId>,
): MysqlDefineConfig<TargetId> {
  const lists = components.requiredCapabilityLists;
  const supplied = new Set(components.capabilityMixins.map(({ name }) => name));
  const unsupplied = [...new Set([...lists, components.driverCapabilityList])].filter(
    (list) => !supplied.has(list),
  );
  if (unsupplied.length > 0) {
    throw new InvariantError(
      `The target "${components.pack.targetId}" names lists it supplies no mixin for, which its refusals would tell an author to include: ${unsupplied.join(', ')}`,
    );
  }
  return (options) => {
    const extensions = options.extensions ?? [];
    const entry = contractEntryOf(options.contract, lists);
    const output = contractOutput(entry.path, options.output);
    const extension = extname(entry.path);
    if (extension === '.ts') {
      if (entry.requiredCapabilities !== undefined) {
        throw typescriptContractEntryWithCapabilities(entry.path);
      }
      return buildConfig(
        components,
        options,
        extensions,
        warnWhenNoConnectionCapability(
          typescriptContractFromPath(entry.path, output, {
            target: components.pack,
            contractBuilderModule: components.contractBuilderModule,
          }),
          components.driverCapabilityList,
          inDefineContract(components.contractBuilderModule),
          entry.path,
        ),
      );
    }
    if (isOtherTypescriptExtension(extension)) {
      throw typescriptContractNotTs(components.pack.targetId, entry.path);
    }
    const listed = entry.requiredCapabilities;
    return buildConfig(
      components,
      options,
      extensions,
      warnWhenNoConnectionCapability(
        prismaContract(entry.path, {
          output,
          target: components.pack,
          createNamespace: mysqlCreateNamespace,
          enumInferenceCodecs: { text: MYSQL_ENUM_CODEC_ID, int: MYSQL_INT_CODEC_ID },
          composedExtensionPackRefs: extensions,
          ...ifDefined(
            'requiredCapabilities',
            listed === undefined
              ? undefined
              : requiredCapabilitiesBesideSchemaFor(
                  blindCast<
                    RequiredCapabilities,
                    'requiredCapabilitiesFor refuses a value that is not a list of capability keys'
                  >(listed),
                  `beside the contract path '${entry.path}' in the config`,
                  lists,
                ),
          ),
          capabilityMixins: components.capabilityMixins,
          missingRequiredCapabilities: {
            kind: 'refuse',
            message: capabilitiesBlockMissing(components.requiredCapabilityLists),
          },
        }),
        components.driverCapabilityList,
        listed === undefined
          ? { kind: 'block' }
          : besideTheContractPath(entry.path, components.configModule),
        entry.path,
      ),
    );
  };
}

const mysqlComponents: MysqlConfigComponents<'mysql'> = {
  ...controlComponents,
  pack: mysqlPackRef,
  typesModule: contractTypesModule,
  migrationModule,
  contractBuilderModule,
  configModule,
  requiredCapabilityLists,
  driverCapabilityList,
  capabilityMixins,
};

/** The `prisma.config.ts` of a MySQL project, whose contract is a Prisma schema or a TypeScript contract. */
export const defineConfig: MysqlDefineConfig<'mysql'> = createMysqlDefineConfig(mysqlComponents);
