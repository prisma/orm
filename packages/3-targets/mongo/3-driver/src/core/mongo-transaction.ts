import type { MongoTransaction } from '@internal/mongo-lowering';
import { type AbstractCursor, BSON, type ClientSession, type Db, type Document } from 'mongodb';
import { MongoDmlQueryable, type SessionOption } from './mongo-dml-queryable';
import {
  callbackFailedError,
  endedByServerError,
  isRefusedArgument,
  isStandaloneRefusal,
  isTransactionGone,
  statementFailedError,
  transactionClosedError,
  transactionUnsupportedError,
} from './transaction-errors';

/** A cursor can only be closed on the server that opened it. When that server is gone, `mongodb` would wait 30 seconds for it by default, for each cursor. The limit applies once the transaction has ended. */
const CLOSE_CURSOR_LIMIT_MS = 1000;

export class MongoTransactionImpl extends MongoDmlQueryable implements MongoTransaction {
  readonly #session: ClientSession;
  readonly #openCursors = new Set<AbstractCursor<Document>>();
  #lastTurn: Promise<unknown> = Promise.resolve();
  /** Why the transaction was rolled back: the error that later work rejects with. */
  #rolledBack: Error | undefined;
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

  answered(): Promise<void> {
    return this.#inTurn(async () => this.#assertUsable());
  }

  commit(): Promise<void> {
    return this.#inTurn(async () => {
      this.#assertUsable();
      this.#closed = true;
      try {
        await this.#session.commitTransaction();
      } catch (error) {
        throw isTransactionGone(error) ? endedByServerError(error) : error;
      } finally {
        await this.#end();
      }
    });
  }

  rollback(reason?: { readonly error: unknown }): Promise<void> {
    return this.#inTurn(() => {
      if (reason !== undefined && !this.#closed) {
        this.#rolledBack ??= callbackFailedError(reason.error);
      }
      this.#closed = true;
      return this.#end();
    });
  }

  protected override async send<T>(
    documents: readonly Document[],
    request: (options: SessionOption) => Promise<T>,
  ): Promise<T> {
    this.#assertUsable();
    this.#assertSerializable(documents);
    return this.#request(() => request({ session: this.#session }));
  }

  protected override async *stream(
    documents: readonly Document[],
    open: (options: SessionOption) => AbstractCursor<Document>,
  ): AsyncIterable<Document> {
    this.#assertUsable();
    this.#assertSerializable(documents);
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
      // No limit here: while the transaction can go on, its next request must wait for the server's answer. If the transaction has ended, the cursor is closed already.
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
        this.#rolledBack = statementFailedError(error);
        await this.#end();
        throw error;
      }
    });
  }

  #assertUsable(): void {
    if (this.#rolledBack !== undefined) throw this.#rolledBack;
    if (this.#closed) throw transactionClosedError();
  }

  /** Finds a value that isn't BSON before anything is sent. The same error raised later could come from a reply, or from the second batch of an insert. */
  #assertSerializable(documents: readonly Document[]): void {
    for (const document of documents) BSON.serialize(document, this.db.bsonOptions);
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
