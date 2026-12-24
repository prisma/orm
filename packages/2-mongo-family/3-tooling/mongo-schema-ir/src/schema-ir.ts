import { freezeNode } from '@internal/framework-components/ir';
import type { MongoSchemaCollection } from './schema-collection';
import { MongoSchemaIRNode } from './schema-node';
import type { MongoSchemaVisitor } from './visitor';

/** Where a schema comes from. One read from a database carries its server's version text, `undefined` when the server gave none. */
export type MongoSchemaSource =
  | { readonly fromDatabase: false }
  | { readonly fromDatabase: true; readonly databaseVersionText: string | undefined };

export class MongoSchemaIR extends MongoSchemaIRNode {
  readonly nodeKind = 'schema' as const;
  /** Fixed sentinel: the schema is always the diff tree's single root. */
  readonly id = 'schema';
  readonly collections: ReadonlyArray<MongoSchemaCollection>;
  readonly collectionNames: ReadonlyArray<string>;
  /** Whether the schema was read from a database, which reports some index options with server defaults filled in. */
  readonly fromDatabase: boolean;
  /** The server's version text, such as `8.0.4`. `undefined` when the server gave none, or when the schema was not read from a database. */
  readonly databaseVersionText: string | undefined;

  private readonly _byName: Map<string, MongoSchemaCollection>;

  constructor(collections: ReadonlyArray<MongoSchemaCollection>, source: MongoSchemaSource) {
    super();
    this.fromDatabase = source.fromDatabase;
    this.databaseVersionText = source.fromDatabase ? source.databaseVersionText : undefined;
    const sorted = [...collections].sort((a, b) => a.name.localeCompare(b.name));
    this.collections = sorted;
    this._byName = new Map(sorted.map((c) => [c.name, c]));
    this.collectionNames = sorted.map((c) => c.name);
    freezeNode(this);
  }

  accept<R>(visitor: MongoSchemaVisitor<R>): R {
    return visitor.schema(this);
  }

  /** The schema from the same source with other collections. */
  withCollections(collections: ReadonlyArray<MongoSchemaCollection>): MongoSchemaIR {
    return new MongoSchemaIR(
      collections,
      this.fromDatabase
        ? { fromDatabase: true, databaseVersionText: this.databaseVersionText }
        : { fromDatabase: false },
    );
  }

  collection(name: string): MongoSchemaCollection | undefined {
    return this._byName.get(name);
  }
}
