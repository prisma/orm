import type { CONTRACT_FORMAT_VERSIONS_READ } from '@internal/contract/stored-format';
import type { Contract } from '@internal/contract/types';
import { blindCast } from '@internal/utils/casts';
import type { JsonObject } from '@internal/utils/json';
import { isOptionalOverRequiredColumns, relationHasForeignKey } from './relation-storage';
import type { SqlStorage, SqlTableOrViewModelStorage } from './types';

export type SqlContractFormatVersion = (typeof CONTRACT_FORMAT_VERSIONS_READ)[number];

/** The part of a contract file that a format version has added content to, as parsed JSON: no namespace, table or index in it is a class instance. */
export interface SqlContractJson {
  readonly storage: {
    readonly namespaces: Readonly<
      Record<
        string,
        {
          readonly id: string;
          /** The entries of each kind, by name, such as `entries['table']?.['user']`. */
          readonly entries: Readonly<Record<string, Readonly<Record<string, JsonObject>>>>;
        }
      >
    >;
  };
  readonly domain: {
    readonly namespaces: Readonly<
      Record<string, { readonly models: Readonly<Record<string, JsonObject>> }>
    >;
  };
}

/** Content that a format version after the first added to a SQL contract. */
export interface FormatVersionContent {
  /** The version that added the content. */
  readonly version: SqlContractFormatVersion;
  /** Names the content in `contract`, such as `the view "public.totals"`, or gives undefined when it has none. */
  readonly nameIn: (contract: SqlContractJson) => string | undefined;
}

function viewIn({ storage }: SqlContractJson): string | undefined {
  for (const [namespaceId, { entries }] of Object.entries(storage.namespaces)) {
    const [name] = Object.keys(entries['view'] ?? {});
    if (name !== undefined) return `the view "${namespaceId}.${name}"`;
  }
  return undefined;
}

function optionalRelationWithoutForeignKeyIn(json: SqlContractJson): string | undefined {
  const contract = blindCast<
    Contract<SqlStorage>,
    'the relation functions read only properties a contract file has, never a class member'
  >(json);
  for (const [namespaceId, { models }] of Object.entries(contract.domain.namespaces)) {
    for (const [modelName, model] of Object.entries(models)) {
      const storage = blindCast<SqlTableOrViewModelStorage, 'SQL contract model storage'>(
        model.storage,
      );
      for (const [relationName, relation] of Object.entries(model.relations ?? {})) {
        if (
          relation.to.space === undefined &&
          contract.domain.namespaces[relation.to.namespace]?.models[relation.to.model] !==
            undefined &&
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
  { version: 2, nameIn: optionalRelationWithoutForeignKeyIn },
];
