import type {
  AggregateWireCommand,
  AnyMongoDmlWireCommand,
  DeleteManyResult,
  DeleteManyWireCommand,
  DeleteOneResult,
  DeleteOneWireCommand,
  FindOneAndDeleteWireCommand,
  FindOneAndUpdateWireCommand,
  InsertManyResult,
  InsertManyWireCommand,
  InsertOneResult,
  InsertOneWireCommand,
  UpdateManyResult,
  UpdateManyWireCommand,
  UpdateOneResult,
  UpdateOneWireCommand,
} from '@internal/mongo-wire';
import { ifDefined } from '@internal/utils/defined';
import { assertNever } from '@internal/utils/invariant-error';
import { type AbstractCursor, BSON, type ClientSession, type Db, type Document } from 'mongodb';

/* v8 ignore start */
export function unreachableKind(value: never): string {
  const candidate: unknown = value;
  if (
    typeof candidate === 'object' &&
    candidate !== null &&
    'kind' in candidate &&
    typeof candidate.kind === 'string'
  ) {
    return candidate.kind;
  }
  return 'unknown';
}
/* v8 ignore stop */

export interface SessionOption {
  readonly session?: ClientSession;
}

function documentsIn(update: Document | readonly Document[]): readonly Document[] {
  return Array.isArray(update) ? update : [update];
}

function collationIn(
  cmd: Pick<AggregateWireCommand | DeleteManyWireCommand, 'collation'>,
): readonly Document[] {
  return cmd.collation === undefined ? [] : [cmd.collation];
}

/** Turns a DML wire command into calls on the `mongodb` package. A subclass decides when each request is sent, and in which session. */
export abstract class MongoDmlQueryable {
  protected readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  /** Runs one request. `bsonValues` are the values from the application that the request turns into BSON, such as documents, filters and pipeline stages. */
  protected abstract send<T>(
    bsonValues: readonly Document[],
    request: (options: SessionOption) => Promise<T>,
  ): Promise<T>;

  protected abstract stream(
    bsonValues: readonly Document[],
    open: (options: SessionOption) => AbstractCursor<Document>,
  ): AsyncIterable<Document>;

  execute<Row = Record<string, unknown>>(wireCommand: AnyMongoDmlWireCommand): AsyncIterable<Row> {
    switch (wireCommand.kind) {
      case 'insertOne':
        return this.executeInsertOneCommand(wireCommand) as AsyncIterable<Row>;
      case 'updateOne':
        return this.executeUpdateOneCommand(wireCommand) as AsyncIterable<Row>;
      case 'insertMany':
        return this.executeInsertManyCommand(wireCommand) as AsyncIterable<Row>;
      case 'updateMany':
        return this.executeUpdateManyCommand(wireCommand) as AsyncIterable<Row>;
      case 'deleteOne':
        return this.executeDeleteOneCommand(wireCommand) as AsyncIterable<Row>;
      case 'deleteMany':
        return this.executeDeleteManyCommand(wireCommand) as AsyncIterable<Row>;
      case 'findOneAndUpdate':
        return this.executeFindOneAndUpdateCommand(wireCommand) as AsyncIterable<Row>;
      case 'findOneAndDelete':
        return this.executeFindOneAndDeleteCommand(wireCommand) as AsyncIterable<Row>;
      case 'aggregate':
        return this.executeAggregateCommand<Row>(wireCommand);
      // v8 ignore next 4
      default:
        return assertNever(
          wireCommand,
          `Unknown wire command kind: ${unreachableKind(wireCommand)}`,
        );
    }
  }

  protected async *executeInsertOneCommand(
    cmd: InsertOneWireCommand,
  ): AsyncIterable<InsertOneResult> {
    const collection = this.db.collection(cmd.collection);
    const { insertedId } = await this.send([cmd.document], (session) =>
      collection.insertOne(cmd.document, session),
    );
    yield { insertedId, document: this.asRead({ _id: insertedId, ...cmd.document }) };
  }

  /**
   * The server stores an inserted document as the driver wrote it, apart from moving `_id` first, so writing it to BSON and reading it back with the client's options gives what a read returns, without a query.
   */
  protected asRead(document: Document): Document {
    const { raw: _raw, ...options } = this.db.bsonOptions;
    return BSON.deserialize(BSON.serialize(document, options), options);
  }

  protected async *executeUpdateOneCommand(
    cmd: UpdateOneWireCommand,
  ): AsyncIterable<UpdateOneResult> {
    const collection = this.db.collection(cmd.collection);
    const result = await this.send([cmd.filter, ...documentsIn(cmd.update)], (session) =>
      collection.updateOne(cmd.filter, cmd.update, { upsert: cmd.upsert, ...session }),
    );
    yield {
      matchedCount: result.matchedCount,
      modifiedCount: result.modifiedCount,
      upsertedCount: result.upsertedCount,
      upsertedId: result.upsertedId ?? undefined,
    };
  }

  protected async *executeInsertManyCommand(
    cmd: InsertManyWireCommand,
  ): AsyncIterable<InsertManyResult> {
    const collection = this.db.collection(cmd.collection);
    const result = await this.send(cmd.documents, (session) =>
      collection.insertMany(cmd.documents as Record<string, unknown>[], session),
    );
    const insertedIds = Object.values(result.insertedIds);
    yield {
      insertedIds,
      insertedCount: result.insertedCount,
      documents: cmd.documents.map((document, index) =>
        this.asRead({ _id: insertedIds[index], ...document }),
      ),
    };
  }

  protected async *executeUpdateManyCommand(
    cmd: UpdateManyWireCommand,
  ): AsyncIterable<UpdateManyResult> {
    const collection = this.db.collection(cmd.collection);
    const result = await this.send([cmd.filter, ...documentsIn(cmd.update)], (session) =>
      collection.updateMany(cmd.filter, cmd.update, {
        upsert: cmd.upsert,
        ...(cmd.bypassDocumentValidation ? { bypassDocumentValidation: true } : {}),
        ...session,
      }),
    );
    yield {
      matchedCount: result.matchedCount,
      modifiedCount: result.modifiedCount,
      upsertedCount: result.upsertedCount,
      upsertedId: result.upsertedId ?? undefined,
    };
  }

  protected async *executeDeleteOneCommand(
    cmd: DeleteOneWireCommand,
  ): AsyncIterable<DeleteOneResult> {
    const collection = this.db.collection(cmd.collection);
    const result = await this.send([cmd.filter], (session) =>
      collection.deleteOne(cmd.filter, session),
    );
    yield { deletedCount: result.deletedCount };
  }

  protected async *executeDeleteManyCommand(
    cmd: DeleteManyWireCommand,
  ): AsyncIterable<DeleteManyResult> {
    const collection = this.db.collection(cmd.collection);
    const result = await this.send([cmd.filter, ...collationIn(cmd)], (session) =>
      collection.deleteMany(cmd.filter, { ...ifDefined('collation', cmd.collation), ...session }),
    );
    yield { deletedCount: result.deletedCount };
  }

  protected async *executeFindOneAndUpdateCommand(
    cmd: FindOneAndUpdateWireCommand,
  ): AsyncIterable<Record<string, unknown>> {
    const collection = this.db.collection(cmd.collection);
    const result = await this.send([cmd.filter, ...documentsIn(cmd.update)], (session) =>
      collection.findOneAndUpdate(cmd.filter, cmd.update, {
        upsert: cmd.upsert,
        ...(cmd.returnDocument != null ? { returnDocument: cmd.returnDocument } : {}),
        ...(cmd.sort != null ? { sort: cmd.sort } : {}),
        ...session,
      }),
    );
    if (result) {
      yield result as Record<string, unknown>;
    }
  }

  protected async *executeFindOneAndDeleteCommand(
    cmd: FindOneAndDeleteWireCommand,
  ): AsyncIterable<Record<string, unknown>> {
    const collection = this.db.collection(cmd.collection);
    const result = await this.send([cmd.filter], (session) =>
      collection.findOneAndDelete(cmd.filter, {
        ...(cmd.sort != null ? { sort: cmd.sort } : {}),
        ...session,
      }),
    );
    if (result) {
      yield result as Record<string, unknown>;
    }
  }

  protected async *executeAggregateCommand<Row>(cmd: AggregateWireCommand): AsyncIterable<Row> {
    const collection = this.db.collection(cmd.collection);
    yield* this.stream([...cmd.pipeline, ...collationIn(cmd)], (session) =>
      collection.aggregate(cmd.pipeline as Record<string, unknown>[], {
        ...(cmd.bypassDocumentValidation ? { bypassDocumentValidation: true } : {}),
        ...ifDefined('collation', cmd.collation),
        ...session,
      }),
    ) as AsyncIterable<Row>;
  }
}

/** Sends each request at once, outside a transaction. */
export class DirectDmlQueryable extends MongoDmlQueryable {
  protected override send<T>(
    _bsonValues: readonly Document[],
    request: (options: SessionOption) => Promise<T>,
  ): Promise<T> {
    return request({});
  }

  protected override stream(
    _bsonValues: readonly Document[],
    open: (options: SessionOption) => AbstractCursor<Document>,
  ): AsyncIterable<Document> {
    return open({});
  }
}
