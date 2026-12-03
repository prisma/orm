import { mysqlAdapterContractContributions } from '@internal/adapter-mysql/adapter';
import sqlFamilyPack from '@internal/family-sql/pack';
import { assembleDataTypeSupport } from '@internal/framework-components/authoring';
import type {
  CodecLookupWithDescriptors,
  DataTypeLookup,
} from '@internal/framework-components/codec';
import type {
  ComponentMetadata,
  ExtensionPackRef,
  TargetPackRef,
} from '@internal/framework-components/components';
import type { RequiredCapabilities } from '@internal/sql-contract/capability-providers';
import {
  type RequiredCapabilitiesFix,
  requiredCapabilitiesFix,
  requiredCapabilitiesFor,
} from '@internal/sql-contract/required-capabilities';
import type {
  AuthoredStorageTypeInstance,
  SqlNamespaceBase,
  SqlNamespaceInput,
} from '@internal/sql-contract/types';
import type {
  ComposedAuthoringHelpers,
  ContractInput,
  EnumTypeHandle,
  MergeEnums,
  ModelLike,
} from '@internal/sql-contract-ts/contract-builder';
import { buildBoundContract } from '@internal/sql-contract-ts/contract-builder';
import { assembleMysqlCodecRegistry } from '@internal/target-mysql/codecs';
import mysqlPack from '@internal/target-mysql/pack';
import { mysqlCreateNamespace } from '@internal/target-mysql/types';
import { blindCast } from '@internal/utils/casts';
import { moduleBase } from '../config/module-base';
import { requiredCapabilityLists } from './required-capability-lists';

type SqlFamily = typeof sqlFamilyPack;
type SqlTargetPack = TargetPackRef<'sql', string>;

/** What a target's adapter adds to every contract: its aggregate overloads. */
type AdapterContributions = { readonly types?: ComponentMetadata['types'] };

type DatabaseTypesConstraint = Record<string, AuthoredStorageTypeInstance>;
type ModelsConstraint = Record<string, ModelLike>;
type EnumsConstraint = Record<string, EnumTypeHandle>;
type ForeignKeyDefaultsConstraint = ContractInput['foreignKeyDefaults'];

type MysqlResult<
  Pack extends SqlTargetPack,
  Adapter extends AdapterContributions,
  Required extends RequiredCapabilities,
  DatabaseTypes extends DatabaseTypesConstraint,
  Models extends ModelsConstraint,
  Extensions extends Record<string, ExtensionPackRef<'sql', string>> | undefined,
  Enums extends EnumsConstraint,
  ForeignKeyDefaults extends ForeignKeyDefaultsConstraint = undefined,
> = ReturnType<
  typeof buildBoundContract<
    SqlFamily,
    Pack,
    {
      readonly databaseTypes?: DatabaseTypes;
      readonly models?: Models;
      readonly extensions?: Extensions;
      readonly enums?: Enums;
      readonly adapter: Adapter;
      readonly requiredCapabilities: Required;
      readonly foreignKeyDefaults?: ForeignKeyDefaults;
      readonly createNamespace: (input: SqlNamespaceInput) => SqlNamespaceBase;
      readonly codecLookup: CodecLookupWithDescriptors;
      readonly dataTypeLookup: DataTypeLookup;
    }
  >
>;

type MysqlBaseScaffold<
  Pack extends SqlTargetPack,
  Required extends RequiredCapabilities,
  Extensions extends Record<string, ExtensionPackRef<'sql', string>> | undefined,
  ForeignKeyDefaults extends ForeignKeyDefaultsConstraint = undefined,
> = Omit<
  ContractInput<SqlFamily, Pack, Record<never, never>, Record<never, never>, Extensions>,
  | 'family'
  | 'target'
  | 'adapter'
  | 'requiredCapabilities'
  | 'foreignKeyDefaults'
  | 'databaseTypes'
  | 'models'
  | 'enums'
  | 'namespaces'
  | 'createNamespace'
  | 'codecLookup'
  | 'dataTypeLookup'
> & {
  /** Everything the contract requires of its database and its connection, each capability as its key, such as `[...mysql8_4, ...mysqlDriver]`, with what the application does not use filtered or left out. The list must not be empty. */
  readonly requiredCapabilities: Required;
  /** Contract-wide defaults for foreign keys' `constraint` and `index`. */
  readonly foreignKeyDefaults?: ForeignKeyDefaults;
  /** Overrides the codecs of the target and the extensions. */
  readonly codecLookup?: CodecLookupWithDescriptors;
  /**
   * Replaces the data types the contract is built with, which are otherwise those of the family, the target and the extensions. Only for an extension's own contract space, which uses the data types of a pack it does not list as an extension. Helper arguments are always read with the packs' data types.
   */
  readonly dataTypeLookup?: DataTypeLookup;
};

type MysqlDefinition<
  Pack extends SqlTargetPack,
  Required extends RequiredCapabilities,
  DatabaseTypes extends DatabaseTypesConstraint,
  Models extends ModelsConstraint,
  Extensions extends Record<string, ExtensionPackRef<'sql', string>> | undefined,
  Enums extends EnumsConstraint,
  ForeignKeyDefaults extends ForeignKeyDefaultsConstraint,
> = MysqlBaseScaffold<Pack, Required, Extensions, ForeignKeyDefaults> & {
  readonly databaseTypes?: DatabaseTypes;
  readonly models?: Models;
  readonly enums?: Enums;
};

type MysqlScaffold<
  Pack extends SqlTargetPack,
  Required extends RequiredCapabilities,
  Extensions extends Record<string, ExtensionPackRef<'sql', string>> | undefined,
  Enums extends EnumsConstraint,
  ForeignKeyDefaults extends ForeignKeyDefaultsConstraint,
> = MysqlBaseScaffold<Pack, Required, Extensions, ForeignKeyDefaults> & {
  readonly enums?: Enums;
};

/** The `defineContract` of MySQL, or of a target that extends it. */
export interface MysqlDefineContract<
  Pack extends SqlTargetPack,
  Adapter extends AdapterContributions,
> {
  <
    const Required extends RequiredCapabilities,
    const DatabaseTypes extends DatabaseTypesConstraint = Record<never, never>,
    const Models extends ModelsConstraint = Record<never, never>,
    const Extensions extends
      | Record<string, ExtensionPackRef<'sql', string>>
      | undefined = undefined,
    const Enums extends EnumsConstraint = Record<never, never>,
    const ForeignKeyDefaults extends ForeignKeyDefaultsConstraint = undefined,
  >(
    definition: MysqlDefinition<
      Pack,
      Required,
      DatabaseTypes,
      Models,
      Extensions,
      Enums,
      ForeignKeyDefaults
    >,
  ): MysqlResult<
    Pack,
    Adapter,
    Required,
    DatabaseTypes,
    Models,
    Extensions,
    Enums,
    ForeignKeyDefaults
  >;
  <
    const Required extends RequiredCapabilities,
    const DatabaseTypes extends DatabaseTypesConstraint = Record<never, never>,
    const Models extends ModelsConstraint = Record<never, never>,
    const Extensions extends
      | Record<string, ExtensionPackRef<'sql', string>>
      | undefined = undefined,
    const ScaffoldEnums extends EnumsConstraint = Record<never, never>,
    const FactoryEnums extends EnumsConstraint = Record<never, never>,
    const ForeignKeyDefaults extends ForeignKeyDefaultsConstraint = undefined,
  >(
    scaffold: MysqlScaffold<Pack, Required, Extensions, ScaffoldEnums, ForeignKeyDefaults>,
    factory: (helpers: ComposedAuthoringHelpers<SqlFamily, Pack, Extensions>) => {
      readonly databaseTypes?: DatabaseTypes;
      readonly models?: Models;
      readonly enums?: FactoryEnums;
    },
  ): MysqlResult<
    Pack,
    Adapter,
    Required,
    DatabaseTypes,
    Models,
    Extensions,
    MergeEnums<ScaffoldEnums, FactoryEnums>,
    ForeignKeyDefaults
  >;
}

export interface MysqlDefineContractOptions<
  Pack extends SqlTargetPack,
  Adapter extends AdapterContributions,
> {
  /** The target's pack ref, whose id the contract carries. */
  readonly target: Pack;
  /** What the target's adapter adds to every contract. */
  readonly adapter: Adapter;
  /** The line the refusal of a missing or empty list shows, with its import. */
  readonly requiredCapabilitiesFix: RequiredCapabilitiesFix;
}

/** Builds the `defineContract` of MySQL, or of a target that extends it, for that target's pack and adapter. */
export function createMysqlDefineContract<
  const Pack extends SqlTargetPack,
  const Adapter extends AdapterContributions,
>(options: MysqlDefineContractOptions<Pack, Adapter>): MysqlDefineContract<Pack, Adapter> {
  const { target, adapter } = options;
  function defineContract(
    definition: MysqlDefinition<
      SqlTargetPack,
      RequiredCapabilities,
      DatabaseTypesConstraint,
      ModelsConstraint,
      undefined,
      EnumsConstraint,
      ForeignKeyDefaultsConstraint
    >,
    factory?: (helpers: ComposedAuthoringHelpers<SqlFamily, SqlTargetPack, undefined>) => {
      readonly databaseTypes?: DatabaseTypesConstraint;
      readonly models?: ModelsConstraint;
      readonly enums?: EnumsConstraint;
    },
  ) {
    const extensionPacks: readonly ExtensionPackRef<'sql', string>[] = Object.values(
      definition.extensions ?? {},
    );
    const bound = {
      ...definition,
      adapter,
      requiredCapabilities: requiredCapabilitiesFor(
        definition.requiredCapabilities,
        'in defineContract',
        options.requiredCapabilitiesFix,
      ),
      createNamespace: mysqlCreateNamespace,
      codecLookup: definition.codecLookup ?? assembleMysqlCodecRegistry(target, extensionPacks),
      dataTypeLookup:
        definition.dataTypeLookup ??
        assembleDataTypeSupport([sqlFamilyPack, target, ...extensionPacks], () => undefined).support
          .lookup,
    };
    if (factory !== undefined) {
      return buildBoundContract(sqlFamilyPack, target, bound, factory);
    }
    return buildBoundContract(sqlFamilyPack, target, bound);
  }
  return blindCast<
    MysqlDefineContract<Pack, Adapter>,
    "the implementation passes target, adapter and the author's required capabilities to buildBoundContract unchanged, so its result is the one the overloads name for Pack, Adapter and Required; TypeScript cannot check overloads that name the outer function's type parameters against it"
  >(defineContract);
}

/** MySQL's `defineContract`. */
export const defineContract: MysqlDefineContract<
  typeof mysqlPack,
  typeof mysqlAdapterContractContributions
> = createMysqlDefineContract({
  target: mysqlPack,
  adapter: mysqlAdapterContractContributions,
  requiredCapabilitiesFix: requiredCapabilitiesFix(
    `${moduleBase}/contract-builder`,
    requiredCapabilityLists,
  ),
});
