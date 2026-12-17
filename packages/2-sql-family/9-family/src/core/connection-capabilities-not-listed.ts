import type { ContractConfig, ContractSourceDiagnostic } from '@internal/config/config-types';
import { CONNECTION } from '@internal/sql-contract/capability-providers';
import { capabilityKeysProvidedBy } from '@internal/sql-contract/family-wiring';
import { besideTheContractPath } from '@internal/sql-contract/required-capabilities';

/**
 * Where the author writes a contract's required capabilities: a Prisma schema's `capabilities` block, or a TypeScript list whose lists are imported from `module`. The list is in `defineContract`, beside a Prisma schema's `path` in the config, or in the options of `source`, the call that builds the contract source. `blockOrSourceOptions` is a Prisma 8 schema source built outside the config, whose list is in its block or in the options it was given; the config cannot tell which.
 */
export type CapabilityListPlace =
  | { readonly kind: 'block' }
  | { readonly kind: 'defineContract'; readonly module: string }
  | { readonly kind: 'besideTheContractPath'; readonly path: string; readonly module: string }
  | { readonly kind: 'sourceOptions'; readonly source: string; readonly module: string }
  | { readonly kind: 'blockOrSourceOptions'; readonly module: string };

type ListPlace = Exclude<
  CapabilityListPlace,
  { readonly kind: 'block' } | { readonly kind: 'blockOrSourceOptions' }
>;

function whereTheListIs(place: ListPlace): string {
  switch (place.kind) {
    case 'defineContract':
      return 'in defineContract';
    case 'besideTheContractPath':
      return besideTheContractPath(place.path);
    case 'sourceOptions':
      return `in the options of ${place.source}`;
  }
}

const UNAVAILABLE =
  'Features that need the connection, such as `transaction()`, are unavailable: your contract declares no dependency on any connection capability.';
const OTHER_DRIVER =
  "If your application connects with another driver, include that driver's list instead.";

/** The warning for a contract that requires no connection capability: how to include `driverList`, the name the target supplies the driver's list under, where the author writes the list. */
export function connectionCapabilitiesNotListed(
  driverList: string,
  place: CapabilityListPlace,
  sourceId: string,
): ContractSourceDiagnostic {
  const diagnostic = { code: 'CONTRACT.CONNECTION_CAPABILITIES_NOT_LISTED', sourceId } as const;
  if (place.kind === 'block') {
    const member = `+${driverList}`;
    return {
      ...diagnostic,
      message: `${UNAVAILABLE} To enable them, add \`${member}\` to the \`capabilities\` block in your schema. ${OTHER_DRIVER}`,
      severity: 'warning',
      data: { member },
    };
  }
  const spread = `...${driverList}`;
  if (place.kind === 'blockOrSourceOptions') {
    const member = `+${driverList}`;
    return {
      ...diagnostic,
      message: `${UNAVAILABLE} To enable them, add the driver's list where your contract's list is written: if you gave the contract source requiredCapabilities, add \`${spread}\` there and \`${driverList}\` to your import from '${place.module}'; otherwise add \`${member}\` to the \`capabilities\` block in your schema, giving the contract source this package's capabilityMixins if it has none. ${OTHER_DRIVER}`,
      severity: 'warning',
      data: { member, spread, module: place.module },
    };
  }
  return {
    ...diagnostic,
    message: `${UNAVAILABLE} To enable them, add \`${spread}\` to requiredCapabilities ${whereTheListIs(place)}, and \`${driverList}\` to your import from '${place.module}'. ${OTHER_DRIVER}`,
    severity: 'warning',
    data: { spread, module: place.module },
  };
}

/** `config`, whose source reports `connectionCapabilitiesNotListed` each time it loads a contract that requires no connection capability. A refused source reports nothing. */
export function warnWhenNoConnectionCapability(
  config: ContractConfig,
  driverList: string,
  place: CapabilityListPlace,
  path: string,
): ContractConfig {
  const { source } = config;
  return {
    ...config,
    source: {
      ...source,
      load: async (context) => {
        const result = await source.load(context);
        if (
          result.ok &&
          capabilityKeysProvidedBy(result.value.requiredCapabilities, CONNECTION).length === 0
        ) {
          context.reportWarning?.(
            connectionCapabilitiesNotListed(driverList, place, context.resolvedInputs[0] ?? path),
          );
        }
        return result;
      },
    },
  };
}
