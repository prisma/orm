/** A collation as MongoDB takes and reports it. Later servers may report other values. */
export interface MongoCollation {
  readonly locale: string;
  readonly caseLevel?: boolean;
  readonly caseFirst?: string;
  readonly strength?: number;
  readonly numericOrdering?: boolean;
  readonly alternate?: string;
  readonly maxVariable?: string;
  readonly backwards?: boolean;
  readonly normalization?: boolean;
  /** MongoDB reports it. A migration operation that names it is refused. */
  readonly version?: string;
}
