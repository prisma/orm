import type { CONTRACT_FORMAT_VERSIONS_READ } from '@internal/contract/stored-format';
import { blindCast } from '@internal/utils/casts';
import type { JsonObject } from '@internal/utils/json';
import type { SerializedIndex } from './serialized-index';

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
}

/** Content that a format version after the first added to a SQL contract. */
export interface FormatVersionContent {
  /** The version that added the content. */
  readonly version: SqlContractFormatVersion;
  /** Names the content in `contract`, such as `the view "public.totals"`, or gives undefined when it has none. */
  readonly nameIn: (contract: SqlContractJson) => string | undefined;
}

/**
 * What each format version added to a SQL contract. A feature that adds content adds one entry here: a contract that has the content is then written in that version, and a file in an earlier version that has it is refused.
 *
 * The first release that reads a version fixes its content. Content a later release adds needs the next version (ADR 331).
 */
export const formatVersionContent: readonly FormatVersionContent[] = [
  { version: 2, nameIn: operatorClassesIn },
];

function operatorClassesIn({ storage }: SqlContractJson): string | undefined {
  const named = Object.values(storage.namespaces).flatMap(({ entries }) =>
    Object.entries(entries['table'] ?? {}).flatMap(([table, { indexes }]) =>
      blindCast<
        readonly Pick<SerializedIndex, 'name' | 'opclasses'>[],
        'the contract schema has checked the indexes of a file, and a contract that is written was built from them'
      >(indexes)
        .filter(({ opclasses }) => opclasses !== undefined)
        .map(({ name }) => `the operator classes of index "${name}" on table "${table}"`),
    ),
  );
  return named.length === 0 ? undefined : named.join(', ');
}
