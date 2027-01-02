import type { MongoTransaction } from '@internal/mongo-lowering';
import { type AbstractCursor, BSON, type ClientSession, type Db, type Document } from 'mongodb';
import { MongoDmlQueryable, type SessionOption } from './mongo-dml-queryable';
import {
  endedByServerError,
  isRefusedArgument,
  isStandaloneRefusal,
  provesNothingStored,
  rolledBackByCallbackError,
  rolledBackByStatementError,
  transactionClosedError,
  transactionUnsupportedError,
} from './transaction-errors';

/** A cursor can only be closed on the server that opened it. When that server is gone, `mongodb` would wait 30 seconds for it by default, for each cursor. The limit applies once the transaction has ended. */
const CLOSE_CURSOR_LIMIT_MS = 1000;

export class MongoTransactionImpl extends MongoDmlQueryable implements MongoTransaction {
  readonly #session: ClientSession;
  readonly #openCursors = new Set<AbstractCursor<Document>>();
  #lastTurn: Promise<unknown> = Promise.resolve();
  /** What later work rejects with, once a failure has rolled the transaction back. */
  #rollbackError: Error | undefined;
  #closed = false;

  private constructor(db: Db, session: ClientSession) {
    super(db);
    this.#session = session;
  }

  static async begin(db: Db): Promise<MongoTransactionImpl> {
    const session = db.client.startSession();
    try {
      session.startTransaction({ readPreference: 'primary' });
    } catch (error) {
      await session.endSession();
      throw error;
    }
    return new MongoTransactionImpl(db, session);
  }

  waitForStatements(): Promise<void> {
    return this.#inTurn(async () => this.#assertUsable());
  }

  commit(): Promise<void> {
    return this.#inTurn(async () => {
      this.#assertUsable();
      this.#closed = true;
      try {
        await this.#session.commitTransaction();
      } catch (error) {
        throw provesNothingStored(error) ? endedByServerError(error) : error;
      } finally {
        await this.#end();
      }
    });
  }

  rollback(failure?: { readonly error: unknown }): Promise<void> {
    return this.#inTurn(async () => {
      try {
        if (failure !== undefined && !this.#closed) {
          this.#rollbackError ??= rolledBackByCallbackError(failure.error);
        }
      } finally {
        this.#closed = true;
        await this.#end();
      }
    });
  }

  protected override async send<T>(
    bsonValues: readonly Document[],
    request: (options: SessionOption) => Promise<T>,
  ): Promise<T> {
    this.#assertUsable();
    this.#assertSerializable(bsonValues);
    return this.#request(() => request({ session: this.#session }));
  }

  protected override async *stream(
    bsonValues: readonly Document[],
    open: (options: SessionOption) => AbstractCursor<Document>,
  ): AsyncIterable<Document> {
    this.#assertUsable();
    this.#assertSerializable(bsonValues);
    const cursor = open({ session: this.#session });
    this.#openCursors.add(cursor);
    const nextBatch = async () =>
      (await cursor.hasNext()) ? cursor.readBufferedDocuments() : undefined;
    try {
      for (;;) {
        const batch = await this.#request(nextBatch);
        if (batch === undefined) return;
        yield* batch;
      }
    } finally {
      // Without CLOSE_CURSOR_LIMIT_MS, because the transaction can go on, and its next request must not be sent before the server has answered this close. If the transaction has ended, the cursor is closed already.
      await this.#inTurn(() => {
        this.#openCursors.delete(cursor);
        return cursor.close();
      });
    }
  }

  /** MongoDB doesn't support parallel requests in one transaction, so each waits for the one before it. */
  #inTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.#lastTurn.then(work);
    this.#lastTurn = turn.catch(() => undefined);
    return turn;
  }

  #request<T>(request: () => Promise<T>): Promise<T> {
    return this.#inTurn(async () => {
      this.#assertUsable();
      try {
        return await request();
      } catch (cause) {
        if (isRefusedArgument(cause)) throw cause;
        const error = isStandaloneRefusal(cause) ? transactionUnsupportedError(cause) : cause;
        this.#rollbackError = rolledBackByStatementError(error);
        await this.#end();
        throw error;
      }
    });
  }

  #assertUsable(): void {
    if (this.#rollbackError !== undefined) throw this.#rollbackError;
    if (this.#closed) throw transactionClosedError();
  }

  /** Finds a value that isn't BSON before anything is sent. Raised later, the same error could also come from a reply or from the second batch of an insert, so it would not show whether the transaction can stay open. */
  #assertSerializable(bsonValues: readonly Document[]): void {
    for (const value of bsonValues) BSON.serialize(value, this.db.bsonOptions);
  }

  /**
   * Aborts the transaction unless a commit was attempted. An abort that doesn't arrive is no error, because the server then ends the transaction at its time limit.
   *
   * The abort goes first, because it frees the documents the transaction changed. MongoDB keeps the cursor of an unfinished stream open after that, so each is closed too, before the session it needs ends. None of the three steps may reject, because that would hide the outcome of the statement or the commit.
   */
  async #end(): Promise<void> {
    if (this.#session.inTransaction()) {
      await Promise.allSettled([this.#session.abortTransaction()]);
    }
    await Promise.allSettled(
      Array.from(this.#openCursors, (cursor) => cursor.close({ timeoutMS: CLOSE_CURSOR_LIMIT_MS })),
    );
    await Promise.allSettled([this.#session.endSession()]);
  }
}
