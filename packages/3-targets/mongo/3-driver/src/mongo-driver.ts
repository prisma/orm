import type { MongoQueryable, MongoTransaction } from '@internal/mongo-lowering';
import type {
  AnyMongoDdlWireCommand,
  AnyMongoDmlWireCommand,
  CollModWireCommand,
  CreateCollectionWireCommand,
  CreateIndexWireCommand,
  DropCollectionWireCommand,
  DropIndexWireCommand,
  RenameCollectionWireCommand,
} from '@internal/mongo-wire';
import { assertNever } from '@internal/utils/invariant-error';
import { type Db, MongoClient } from 'mongodb';
import { DRIVER_INFO } from './core/driver-info';
import { DirectDmlQueryable, unreachableKind } from './core/mongo-dml-queryable';
import { MongoTransactionImpl } from './core/mongo-transaction';

/**
 * Database `dbName` of `client`, or the one its URL names, with two of the client's options overridden:
 * - `forceServerObjectId`: the driver makes the `_id` of an inserted document, because an insert result carries it and the server does not return one it made.
 * - `promoteBuffers`: the driver reads binary data as a `Binary`, because a `Buffer` has lost the subtype, which tells a UUID from plain bytes.
 */
export function openDatabase(client: MongoClient, dbName?: string): Db {
  return client.db(dbName, { forceServerObjectId: false, promoteBuffers: false });
}

export class MongoDriverImpl implements MongoQueryable {
  /** Private, because this class is published through the control driver, and the published types name no other type of `mongodb` than the client, the database and the document. */
  readonly #dml: DirectDmlQueryable;
  protected readonly db: Db;
  protected readonly client: MongoClient | undefined;

  protected constructor(db: Db, client: MongoClient | undefined) {
    this.#dml = new DirectDmlQueryable(db);
    this.db = db;
    this.client = client;
  }

  static async fromConnection(uri: string, dbName: string): Promise<MongoDriverImpl> {
    const client = new MongoClient(uri, { driverInfo: DRIVER_INFO });
    try {
      await client.connect();
    } catch (error) {
      await client.close();
      throw error;
    }
    return new MongoDriverImpl(openDatabase(client, dbName), client);
  }

  static fromDb(db: Db): MongoDriverImpl {
    return new MongoDriverImpl(db, undefined);
  }

  beginTransaction(): Promise<MongoTransaction> {
    return MongoTransactionImpl.begin(this.db);
  }

  execute<Row = Record<string, unknown>>(wireCommand: AnyMongoDmlWireCommand): AsyncIterable<Row> {
    return this.#dml.execute<Row>(wireCommand);
  }

  async run(wireCommand: AnyMongoDdlWireCommand): Promise<void> {
    switch (wireCommand.kind) {
      case 'createCollection':
        return this.executeCreateCollectionCommand(wireCommand);
      case 'createIndex':
        return this.executeCreateIndexCommand(wireCommand);
      case 'dropCollection':
        return this.executeDropCollectionCommand(wireCommand);
      case 'renameCollection':
        return this.executeRenameCollectionCommand(wireCommand);
      case 'dropIndex':
        return this.executeDropIndexCommand(wireCommand);
      case 'collMod':
        return this.executeCollModCommand(wireCommand);
      // v8 ignore next 4
      default:
        return assertNever(
          wireCommand,
          `Unknown DDL wire command kind: ${unreachableKind(wireCommand)}`,
        );
    }
  }

  async close(): Promise<void> {
    await this.client?.close();
  }

  protected async executeCreateCollectionCommand(cmd: CreateCollectionWireCommand): Promise<void> {
    const {
      validator,
      validationLevel,
      validationAction,
      capped,
      size,
      max,
      timeseries,
      collation,
      changeStreamPreAndPostImages,
      clusteredIndex,
    } = cmd;
    await this.db.createCollection(cmd.collection, {
      ...(validator !== undefined ? { validator } : {}),
      ...(validationLevel !== undefined ? { validationLevel } : {}),
      ...(validationAction !== undefined ? { validationAction } : {}),
      ...(capped !== undefined ? { capped } : {}),
      ...(size !== undefined ? { size } : {}),
      ...(max !== undefined ? { max } : {}),
      ...(timeseries !== undefined ? { timeseries } : {}),
      ...(collation !== undefined ? { collation } : {}),
      ...(changeStreamPreAndPostImages !== undefined ? { changeStreamPreAndPostImages } : {}),
      ...(clusteredIndex !== undefined ? { clusteredIndex } : {}),
    });
  }

  protected async executeCreateIndexCommand(cmd: CreateIndexWireCommand): Promise<void> {
    const {
      unique,
      sparse,
      expireAfterSeconds,
      partialFilterExpression,
      name,
      wildcardProjection,
      collation,
      weights,
      default_language,
      language_override,
    } = cmd;
    await this.db.collection(cmd.collection).createIndex(cmd.key, {
      ...(unique !== undefined ? { unique } : {}),
      ...(sparse !== undefined ? { sparse } : {}),
      ...(expireAfterSeconds !== undefined ? { expireAfterSeconds } : {}),
      ...(partialFilterExpression !== undefined ? { partialFilterExpression } : {}),
      ...(name !== undefined ? { name } : {}),
      ...(wildcardProjection !== undefined ? { wildcardProjection } : {}),
      ...(collation !== undefined ? { collation } : {}),
      ...(weights !== undefined ? { weights } : {}),
      ...(default_language !== undefined ? { default_language } : {}),
      ...(language_override !== undefined ? { language_override } : {}),
    });
  }

  protected async executeDropCollectionCommand(cmd: DropCollectionWireCommand): Promise<void> {
    await this.db.collection(cmd.collection).drop();
  }

  protected async executeRenameCollectionCommand(cmd: RenameCollectionWireCommand): Promise<void> {
    await this.db.renameCollection(cmd.collection, cmd.to);
  }

  protected async executeDropIndexCommand(cmd: DropIndexWireCommand): Promise<void> {
    await this.db.collection(cmd.collection).dropIndex(cmd.name);
  }

  protected async executeCollModCommand(cmd: CollModWireCommand): Promise<void> {
    const { validator, validationLevel, validationAction, changeStreamPreAndPostImages } = cmd;
    await this.db.command({
      collMod: cmd.collection,
      ...(validator !== undefined ? { validator } : {}),
      ...(validationLevel !== undefined ? { validationLevel } : {}),
      ...(validationAction !== undefined ? { validationAction } : {}),
      ...(changeStreamPreAndPostImages !== undefined ? { changeStreamPreAndPostImages } : {}),
    });
  }
}
