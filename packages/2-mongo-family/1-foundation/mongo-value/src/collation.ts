/** A collation as MongoDB takes and reports it. Later servers may report other values. MongoDB also reports a `version`, which this type leaves out because it can't be set. */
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
}
