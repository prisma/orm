/**
 * The settings a database records for itself as a whole, one record per database, as it stores them. A contract space's signature is read apart from it. See ADR 320.
 */
export interface DatabaseConfigRecord {
  /** The database's policies as it stores them, for `databasePoliciesOf` to read; `undefined` when it records none. */
  readonly policies: unknown;
}
