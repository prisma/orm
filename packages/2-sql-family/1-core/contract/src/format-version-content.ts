import type { CONTRACT_FORMAT_VERSIONS_READ } from '@internal/contract/stored-format';
import type { Contract } from '@internal/contract/types';
import { blindCast } from '@internal/utils/casts';
import { isOptionalOverRequiredColumns, relationHasForeignKey } from './relation-storage';
import type { SqlStorage, SqlTableOrViewModelStorage } from './types';

export type SqlContractFormatVersion = (typeof CONTRACT_FORMAT_VERSIONS_READ)[number];

/** Content that a format version after the first added to a SQL contract. */
export interface FormatVersionContent {
  /** The version that added the content. */
  readonly version: SqlContractFormatVersion;
  /** Names the content in `contract`, such as `the view "public.totals"`, or gives undefined when it has none. */
  readonly nameIn: (contract: Contract<SqlStorage>) => string | undefined;
}

function viewIn(contract: Contract<SqlStorage>): string | undefined {
  for (const [namespaceId, { entries }] of Object.entries(contract.storage.namespaces)) {
    for (const name of Object.keys(entries.view ?? {})) return `the view "${namespaceId}.${name}"`;
  }
  return undefined;
}

function optionalRelationOverRequiredFieldsIn(contract: Contract<SqlStorage>): string | undefined {
  for (const [namespaceId, namespace] of Object.entries(contract.domain.namespaces)) {
    for (const [modelName, model] of Object.entries(namespace.models)) {
      const storage = blindCast<SqlTableOrViewModelStorage, 'SQL contract model storage'>(
        model.storage,
      );
      for (const [relationName, relation] of Object.entries(model.relations ?? {})) {
        if (
          'on' in relation &&
          (relation.cardinality === '1:1' || relation.cardinality === 'N:1') &&
          relation.to.space === undefined &&
          isOptionalOverRequiredColumns(contract, storage, relation) &&
          !relationHasForeignKey(contract, storage, relation)
        ) {
          return `the optional relation "${relationName}" of model "${namespaceId}:${modelName}", whose fields are all required`;
        }
      }
    }
  }
  return undefined;
}

/**
 * What each format version added to a SQL contract. A feature that adds content adds one entry here: a contract that has the content is then written in that version, and a file in an earlier version that has it is refused.
 *
 * The first release that reads a version fixes its content. Content a later release adds needs the next version (ADR 331).
 */
export const formatVersionContent: readonly FormatVersionContent[] = [
  { version: 2, nameIn: viewIn },
  { version: 2, nameIn: optionalRelationOverRequiredFieldsIn },
];
