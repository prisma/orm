import type { ContractConfig } from '@internal/config/config-types';
import type { CapabilityListPlace } from '@internal/family-sql/contract-entry';

const placesOfSources = new WeakMap<object, CapabilityListPlace>();

/** `config`, recorded as a source whose list is written at `place`, so that `defineConfig`'s warnings can name the call that wrote it. */
export function withCapabilityListPlace(
  config: ContractConfig,
  place: CapabilityListPlace,
): ContractConfig {
  placesOfSources.set(config.source, place);
  return config;
}

/** Where the list of `source` is written, when the function that built it recorded it. */
export function capabilityListPlaceOf(source: object): CapabilityListPlace | undefined {
  return placesOfSources.get(source);
}
