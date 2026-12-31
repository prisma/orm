import { freezeNode } from '@internal/framework-components/ir';
import type { MongoIndexKey } from '@internal/mongo-contract';
import type { MongoCollation } from '@internal/mongo-value';
import { MongoSchemaIRNode } from './schema-node';
import type { MongoSchemaVisitor } from './visitor';

export interface MongoSchemaIndexOptions {
  readonly name: string;
  readonly keys: ReadonlyArray<MongoIndexKey>;
  readonly building?: boolean | undefined;
  readonly missingOnShards?: readonly string[] | undefined;
  readonly unique?: boolean | undefined;
  readonly sparse?: boolean | undefined;
  readonly expireAfterSeconds?: number | undefined;
  readonly partialFilterExpression?: Record<string, unknown> | undefined;
  readonly wildcardProjection?: Record<string, 0 | 1> | undefined;
  readonly collation?: MongoCollation | undefined;
  readonly weights?: Record<string, number> | undefined;
  readonly default_language?: string | undefined;
  readonly language_override?: string | undefined;
}

export class MongoSchemaIndex extends MongoSchemaIRNode {
  readonly nodeKind = 'index' as const;
  /** The index name, which MongoDB keeps unique within a collection. */
  readonly id: string;
  readonly name: string;
  readonly keys: ReadonlyArray<MongoIndexKey>;
  /** True while MongoDB still fills the index and can still remove it. Absent once it is finished. */
  readonly building?: boolean | undefined;
  /** The shards that hold part of the collection and lack the index, when other shards have it and none is still creating it. MongoDB leaves this when a document on such a shard does not fit. */
  readonly missingOnShards?: readonly string[] | undefined;
  readonly unique: boolean;
  readonly sparse?: boolean | undefined;
  readonly expireAfterSeconds?: number | undefined;
  readonly partialFilterExpression?: Record<string, unknown> | undefined;
  readonly wildcardProjection?: Record<string, 0 | 1> | undefined;
  readonly collation?: MongoCollation | undefined;
  readonly weights?: Record<string, number> | undefined;
  readonly default_language?: string | undefined;
  readonly language_override?: string | undefined;

  constructor(options: MongoSchemaIndexOptions) {
    super();
    this.id = options.name;
    this.name = options.name;
    this.keys = options.keys;
    this.building = options.building;
    this.missingOnShards = options.missingOnShards;
    this.unique = options.unique ?? false;
    this.sparse = options.sparse;
    this.expireAfterSeconds = options.expireAfterSeconds;
    this.partialFilterExpression = options.partialFilterExpression;
    this.wildcardProjection = options.wildcardProjection;
    this.collation = options.collation;
    this.weights = options.weights;
    this.default_language = options.default_language;
    this.language_override = options.language_override;
    freezeNode(this);
  }

  accept<R>(visitor: MongoSchemaVisitor<R>): R {
    return visitor.index(this);
  }
}
