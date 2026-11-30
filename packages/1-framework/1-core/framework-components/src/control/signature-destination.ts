import type { DatabasePolicies } from './database-policies';

/** What a marker write records for a space. */
export interface SignatureDestination {
  readonly storageHash: string;
  readonly profileHash: string;
  /** Written verbatim when supplied, merged with the stored ones by an update; left as stored when omitted. */
  readonly invariants?: readonly string[];
  /** The database's policies, recorded in its config when supplied: written with the application space's marker, in the same write where the database has no transaction around it. Only the application space's marker carries them. */
  readonly databasePolicies?: DatabasePolicies;
}

export type SignatureInsert = Pick<
  SignatureDestination,
  'storageHash' | 'profileHash' | 'invariants'
>;
