import { freezeNode } from '@internal/framework-components/ir';
import type { MongoSchemaCollection } from './schema-collection';
import { MongoSchemaIRNode } from './schema-node';
import type { MongoSchemaVisitor } from './visitor';

/** A migration of a contract space that a run has begun and not finished. `migration` is missing when this release cannot read the record: a later release wrote it in another form, or it is `damaged`. */
export interface UnfinishedMigrationSummary {
  readonly space: string;
  readonly migration?: { readonly name: string; readonly from: string; readonly to: string };
  /** Set when somebody has changed the record, so that no release can read it. */
  readonly damaged?: true;
  /** The ids of the operations that have finished. */
  readonly finishedOperations: readonly string[];
  /** Set when a finished operation is a copy or has no check: only `db migrate` goes on after one. */
  readonly copiedOrUnchecked?: true;
  /** The names of the collections that the finished operations left. A plan has to leave them alone until the migration has finished. */
  readonly collections?: readonly string[];
}

export class MongoSchemaIR extends MongoSchemaIRNode {
  readonly nodeKind = 'schema' as const;
  /** Fixed sentinel: the schema is always the diff tree's single root. */
  readonly id = 'schema';
  readonly collections: ReadonlyArray<MongoSchemaCollection>;
  readonly collectionNames: ReadonlyArray<string>;
  /** Whether the schema was read from a database, which reports some index options with server defaults filled in. */
  readonly fromDatabase: boolean;
  /** The migrations the database has unfinished. Absent when there are none, and also when nobody looked, as in a schema made from a contract, or when the server refused the read. */
  readonly unfinishedMigrations?: ReadonlyArray<UnfinishedMigrationSummary> | undefined;

  private readonly _byName: Map<string, MongoSchemaCollection>;

  constructor(
    collections: ReadonlyArray<MongoSchemaCollection>,
    options: {
      readonly fromDatabase: boolean;
      readonly unfinishedMigrations?: ReadonlyArray<UnfinishedMigrationSummary>;
    },
  ) {
    super();
    this.fromDatabase = options.fromDatabase;
    if (options.unfinishedMigrations !== undefined && options.unfinishedMigrations.length > 0) {
      this.unfinishedMigrations = options.unfinishedMigrations;
    }
    const sorted = [...collections].sort((a, b) => a.name.localeCompare(b.name));
    this.collections = sorted;
    this._byName = new Map(sorted.map((c) => [c.name, c]));
    this.collectionNames = sorted.map((c) => c.name);
    freezeNode(this);
  }

  accept<R>(visitor: MongoSchemaVisitor<R>): R {
    return visitor.schema(this);
  }

  collection(name: string): MongoSchemaCollection | undefined {
    return this._byName.get(name);
  }
}
