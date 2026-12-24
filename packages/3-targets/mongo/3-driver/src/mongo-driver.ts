import type { MongoQueryable, MongoTransaction } from '@internal/mongo-lowering';
import type {
  AnyMongoDdlWireCommand,
  CollModWireCommand,
  CreateCollectionWireCommand,
  CreateIndexWireCommand,
  DropCollectionWireCommand,
  DropIndexWireCommand,
  RenameCollectionWireCommand,
} from '@internal/mongo-wire';
import { assertNever } from '@internal/utils/invariant-error';
import { type AbstractCursor, type Db, type Document, MongoClient } from 'mongodb';
import { DRIVER_INFO } from './core/driver-info';
import { MongoDmlQueryable, type SessionOption, unreachableKind } from './core/mongo-dml-queryable';
import { MongoTransactionImpl } from './core/mongo-transaction';

export class MongoDriverImpl extends MongoDmlQueryable implements MongoQueryable {
  protected readonly client: MongoClient | undefined;

  protected constructor(db: Db, client: MongoClient | undefined) {
    super(db);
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
    return new MongoDriverImpl(client.db(dbName), client);
  }

  static fromDb(db: Db): MongoDriverImpl {
    return new MongoDriverImpl(db, undefined);
  }

  beginTransaction(): Promise<MongoTransaction> {
    return MongoTransactionImpl.begin(this.db);
  }

  protected override send<T>(
    _documents: readonly Document[],
    request: (options: SessionOption) => Promise<T>,
  ): Promise<T> {
    return request({});
  }

  protected override stream(
    _documents: readonly Document[],
    open: (options: SessionOption) => AbstractCursor<Document>,
  ): AsyncIterable<Document> {
    return open({});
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
