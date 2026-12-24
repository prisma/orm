import type { Contract } from '@internal/contract/types';
import { runtimeError } from '@internal/framework-components/runtime';
import { modelSources } from '@internal/sql-contract/family-wiring';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { CodecDescriptorRegistry } from '@internal/sql-relational-core/query-lane-context';

export function extractCodecIds(contract: Contract<SqlStorage>): Set<string> {
  return new Set(
    modelSources(contract.storage).flatMap(({ columns }) =>
      Object.values(columns).map(({ codecId }) => codecId),
    ),
  );
}

type ColumnCodecRef = {
  readonly namespaceId: string;
  readonly table: string;
  readonly column: string;
  readonly codecId: string;
};

function extractColumnCodecRefs(contract: Contract<SqlStorage>): ColumnCodecRef[] {
  return modelSources(contract.storage).flatMap(({ namespaceId, name, columns }) =>
    Object.entries(columns).map(([column, { codecId }]) => ({
      namespaceId,
      table: name,
      column,
      codecId,
    })),
  );
}

export function validateContractCodecMappings(
  registry: CodecDescriptorRegistry,
  contract: Contract<SqlStorage>,
): void {
  const invalidCodecs = extractColumnCodecRefs(contract).filter(
    (ref) => registry.descriptorFor(ref.codecId) === undefined,
  );

  if (invalidCodecs.length > 0) {
    const details: Record<string, unknown> = {
      contractTarget: contract.target,
      invalidCodecs,
    };

    throw runtimeError(
      'RUNTIME.CODEC_MISSING',
      `Missing codec implementations for column codecIds: ${invalidCodecs.map((c) => `${c.namespaceId}.${c.table}.${c.column} (${c.codecId})`).join(', ')}`,
      details,
    );
  }
}

export function validateCodecRegistryCompleteness(
  registry: CodecDescriptorRegistry,
  contract: Contract<SqlStorage>,
): void {
  validateContractCodecMappings(registry, contract);
}
