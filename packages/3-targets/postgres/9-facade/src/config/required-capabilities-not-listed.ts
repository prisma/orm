import type {
  ContractConfig,
  ContractSourceContext,
  ContractSourceDiagnostic,
} from '@internal/config/config-types';
import { RequiredCapabilitiesList } from '@internal/family-sql/contract-entry-nodes';
import type { RebuildWithRequiredCapabilities } from '@internal/sql-contract-psl/provider';
import { renderImports, type TsExpression } from '@internal/ts-render';
import {
  defaultRequiredCapabilities,
  hasDefaultRequiredCapabilities,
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
    message: `Your contract does not list the capabilities it requires, so it requires those of the newest PostgreSQL version and of the driver. Prisma 8.0 removes this default and requires the list. Write this ${place.where}, with its import:\n\n${line}\n\n${imports}`,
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
 * `rebuild` is how to build the Prisma schema source again with a list, recorded when it was built with no `requiredCapabilities` option, read before any wrapper spreads the source. Such a source is built again with the default, and warns each time it loads; one given `requiredCapabilities`, even `[]`, is left as written. A TypeScript contract built by `defineContract` without a list already has the default.
 */
export function defaultRequiredCapabilitiesOfReadySource(
  config: ContractConfig,
  rebuild: RebuildWithRequiredCapabilities | undefined,
  refuse: (config: ContractConfig) => ContractConfig,
): ContractConfig {
  const path = config.source.inputs?.[0];
  if (rebuild !== undefined) {
    return warnWhenRequiredCapabilitiesDefaulted(
      refuse(rebuild(defaultRequiredCapabilities)),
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
