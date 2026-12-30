import type { DatabasePolicies } from './database-policies';

/** What a signature write records for a space. */
export interface ContractSignatureDestination {
  readonly storageHash: string;
  readonly profileHash: string;
  /** Written verbatim when supplied, merged with the stored ones by an update; left as stored when omitted. */
  readonly invariants?: readonly string[];
  /** The database's policies, recorded in its config when supplied, when the application space's signature is written. Only the application space's signature carries them. */
  readonly databasePolicies?: DatabasePolicies;
}

export type ContractSignatureInsert = Pick<
  ContractSignatureDestination,
  'storageHash' | 'profileHash' | 'invariants'
>;
