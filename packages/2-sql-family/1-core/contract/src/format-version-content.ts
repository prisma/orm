import { blindCast } from '@internal/utils/casts';
import type { JsonObject } from '@internal/utils/json';
import type { SerializedIndex } from './serialized-index';

/** The format versions a SQL contract can be written in, oldest first. `convertContractDocument` reads each of them. */
export const SQL_CONTRACT_FORMAT_VERSIONS = [1, 2] as const;

export type SqlContractFormatVersion = (typeof SQL_CONTRACT_FORMAT_VERSIONS)[number];

/** The part of a contract that an entry looks at, as plain JSON: no namespace, table or index in it is a class instance. The answer that counts is the one for the family's normal form, which leaves out fields that equal their absence; a file is first looked at as it is. */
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
  /** The text a refusal uses for the content in `contract`, such as `the view "public.totals"`, or undefined when it has none. */
  readonly nameIn: (contract: SqlContractJson) => string | undefined;
}

/**
 * What each format version added to a SQL contract. A feature that adds content adds one entry here: a contract that has the content is then written in that version, and a file in an earlier version that has it is refused.
 *
 * An entry may find only content that releases reading the earlier version refuse or misread. If it finds content they accept, files that are already written with it are refused.
 *
 * The first release that reads a version fixes its content. Content added after that needs the next version (ADR 331).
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
