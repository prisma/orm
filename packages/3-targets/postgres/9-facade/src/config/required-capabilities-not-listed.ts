import type {
  ContractConfig,
  ContractSourceContext,
  ContractSourceDiagnostic,
} from '@internal/config/config-types';
import { RequiredCapabilitiesList } from '@internal/family-sql/contract-entry';
import { capabilitiesBlockSource } from '@internal/sql-contract/required-capabilities';
import type {
  MissingRequiredCapabilities,
  SourceRebuild,
} from '@internal/sql-contract-psl/provider';
import { renderImports, type TsExpression } from '@internal/ts-render';
import { capabilityMixins } from '../contract/capability-mixins';
import {
  defaultRequiredCapabilities,
  hasDefaultRequiredCapabilities,
  recordDefaultRequiredCapabilities,
} from '../contract/contract-capabilities';
import { defaultRequiredCapabilityLists } from '../contract/default-required-capability-lists';
import { contractBuilderModule } from './components';
import { configModule } from './module-base';

/** What the author writes to list the capabilities a contract left out, rendered as `init` writes it, and where. Prisma 8.0 removes it. */
export interface RequiredCapabilitiesPlace {
  /** The property the author writes: `requiredCapabilities` or `contract`. */
  readonly key: string;
  readonly value: TsExpression;
  /** Where the property goes, such as `in defineContract`. */
  readonly where: string;
  /** The contract source's path, which the warning is reported at. */
  readonly path: string;
  /** The names the config that reaches this place already imports, which the warning leaves out of its import. */
  readonly alreadyImported: readonly string[];
}

/** The place in `defineContract`, for a TypeScript contract. Prisma 8.0 removes it. */
export function inDefineContract(path: string): RequiredCapabilitiesPlace {
  return {
    key: 'requiredCapabilities',
    value: new RequiredCapabilitiesList(contractBuilderModule, defaultRequiredCapabilityLists),
    where: 'in defineContract',
    path,
    alreadyImported: [],
  };
}

/** The place in the config, where `entry` replaces the contract entry of a config that already imports `alreadyImported`. Prisma 8.0 removes it. */
export function asTheContractEntry(
  entry: TsExpression,
  path: string,
  alreadyImported: readonly string[] = [],
): RequiredCapabilitiesPlace {
  return {
    key: 'contract',
    value: entry,
    where: 'as the contract entry in the config',
    path,
    alreadyImported,
  };
}

const DEFAULTED =
  'Your contract does not list the capabilities it requires, so it requires those of the newest PostgreSQL version and of the driver. Prisma 8.0 removes this default and requires the list.';

/** The warning for a Prisma schema that lists no required capabilities: the `capabilities` block to add to it. Prisma 8.0 removes it. */
export function capabilitiesBlockNotListed(sourceId: string): ContractSourceDiagnostic {
  const block = capabilitiesBlockSource(defaultRequiredCapabilityLists);
  return {
    code: 'CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED',
    message: `${DEFAULTED} Add this to your schema:\n\n${block}`,
    sourceId,
    severity: 'warning',
    data: { block },
  };
}

/** What a Prisma schema whose contract lists no capabilities requires: the default list, recorded on the contract the source finally returns, so that `warnWhenPrismaSchemaDefaulted` warns. Prisma 8.0 removes it. */
export const prismaSchemaDefault: MissingRequiredCapabilities = {
  kind: 'default',
  requiredCapabilities: defaultRequiredCapabilities,
  onDefaulted: (contract) => recordDefaultRequiredCapabilities(contract),
};

/** `config`, a Prisma schema at `path` built with `prismaSchemaDefault`, whose source reports `capabilitiesBlockNotListed` each time it loads a contract that took the default. It wraps any target check, so a refused contract warns nothing. Prisma 8.0 removes it. */
export function warnWhenPrismaSchemaDefaulted(
  config: ContractConfig,
  path: string,
): ContractConfig {
  const { source } = config;
  return {
    ...config,
    source: {
      ...source,
      load: async (context) => {
        const result = await source.load(context);
        if (result.ok && hasDefaultRequiredCapabilities(result.value)) {
          context.reportWarning?.(capabilitiesBlockNotListed(context.resolvedInputs[0] ?? path));
        }
        return result;
      },
    },
  };
}

/** The warning the commands that load the contract source report for a contract that lists no required capabilities: what to write and its import. Prisma 8.0 removes it. */
export function requiredCapabilitiesNotListed(
  place: RequiredCapabilitiesPlace,
  sourceId: string,
): ContractSourceDiagnostic {
  const line = `${place.key}: ${place.value.renderTypeScript()}`;
  const imports = renderImports(
    place.value
      .importRequirements()
      .filter(({ symbol }) => !place.alreadyImported.includes(symbol)),
  ).trim();
  return {
    code: 'CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED',
    message: `${DEFAULTED} Write this ${place.where}, with its import:\n\n${line}\n\n${imports}`,
    sourceId,
    severity: 'warning',
    data: { line, imports },
  };
}

function reportNotListed(context: ContractSourceContext, place: RequiredCapabilitiesPlace): void {
  context.reportWarning?.(
    requiredCapabilitiesNotListed(place, context.resolvedInputs[0] ?? place.path),
  );
}

/** `config` whose source reports `requiredCapabilitiesNotListed` each time it loads a contract that `defaulted` says was built with the default list. Prisma 8.0 removes it. */
export function warnWhenRequiredCapabilitiesDefaulted(
  config: ContractConfig,
  place: RequiredCapabilitiesPlace,
  defaulted: (loaded: unknown) => boolean,
): ContractConfig {
  const { source } = config;
  return {
    ...config,
    source: {
      ...source,
      load: async (context) => {
        const result = await source.load(context);
        if (result.ok && defaulted(result.value)) reportNotListed(context, place);
        return result;
      },
    },
  };
}

const inTheSourceOptions: Omit<RequiredCapabilitiesPlace, 'path'> = {
  key: 'requiredCapabilities',
  value: new RequiredCapabilitiesList(configModule, defaultRequiredCapabilityLists),
  where: 'in the options of the contract source given to defineConfig',
  alreadyImported: [],
};

/**
 * A ready `ContractConfig`, such as `prismaContract(...)` or `typescriptContract(contract)`, given the default required capabilities and the warning when its source lists none, and refused by `refuse` when it was built for another target. Prisma 8.0 removes this default and requires the list.
 *
 * `rebuild` is how to build the source again, recorded when it was built with no `requiredCapabilities` option, read before any wrapper spreads the source. A Prisma 8 schema is built again with this package's mixins and its rule for a missing list, so its `capabilities` block decides the list and the default applies only when it has none. A Prisma 7 schema is built again with the default list, and warns each time it loads. One given `requiredCapabilities`, even `[]`, is left as written. A TypeScript contract built by `defineContract` without a list already has the default.
 */
export function defaultRequiredCapabilitiesOfReadySource(
  config: ContractConfig,
  rebuild: SourceRebuild | undefined,
  refuse: (config: ContractConfig) => ContractConfig,
): ContractConfig {
  const path = config.source.inputs?.[0];
  if (rebuild?.kind === 'schema') {
    return warnWhenPrismaSchemaDefaulted(
      refuse(
        rebuild.rebuild({ missingRequiredCapabilities: prismaSchemaDefault, capabilityMixins }),
      ),
      path ?? 'config',
    );
  }
  if (rebuild?.kind === 'list') {
    return warnWhenRequiredCapabilitiesDefaulted(
      refuse(rebuild.rebuild(defaultRequiredCapabilities)),
      { ...inTheSourceOptions, path: path ?? 'config' },
      () => true,
    );
  }
  return warnWhenRequiredCapabilitiesDefaulted(
    refuse(config),
    inDefineContract(path ?? 'typescriptContract'),
    hasDefaultRequiredCapabilities,
  );
}
