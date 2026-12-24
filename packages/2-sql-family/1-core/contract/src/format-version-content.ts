import type { CONTRACT_FORMAT_VERSIONS_READ } from '@internal/contract/stored-format';
import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from './types';

export type SqlContractFormatVersion = (typeof CONTRACT_FORMAT_VERSIONS_READ)[number];

/** Content that a format version after the first added to a SQL contract. */
export interface FormatVersionContent {
  /** The version that added the content. */
  readonly version: SqlContractFormatVersion;
  /** Names the content in `contract`, such as `the view "public.totals"`, or gives undefined when it has none. */
  readonly nameIn: (contract: Contract<SqlStorage>) => string | undefined;
}

/**
 * What each format version added to a SQL contract. A feature that adds content adds one entry here: a contract that has the content is then written in that version, and a file in an earlier version that has it is refused.
 *
 * The first release that reads a version fixes its content. Content a later release adds needs the next version (ADR 331).
 */
export const formatVersionContent: readonly FormatVersionContent[] = [];
