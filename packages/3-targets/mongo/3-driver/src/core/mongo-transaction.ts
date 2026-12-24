import type { MongoTransaction } from '@internal/mongo-lowering';
import { type AbstractCursor, BSON, type ClientSession, type Db, type Document } from 'mongodb';
import { MongoDmlQueryable, type SessionOption } from './mongo-dml-queryable';
import {
  endedByServerError,
  isRefusedArgument,
  isStandaloneRefusal,
  isTransactionGone,
  statementFailedError,
  transactionClosedError,
  transactionUnsupportedError,
} from './transaction-errors';

export class MongoTransactionImpl extends MongoDmlQueryable implements MongoTransaction {
  readonly #session: ClientSession;
  readonly #openCursors = new Set<AbstractCursor<Document>>();
  #lastTurn: Promise<unknown> = Promise.resolve();
  #firstFailure: { readonly error: unknown } | undefined;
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

  commit(): Promise<void> {
    return this.#inTurn(async () => {
      this.#assertUsable();
      this.#closed = true;
      try {
        await this.#closeCursors();
        await this.#session.commitTransaction();
      } catch (error) {
        throw isTransactionGone(error) ? endedByServerError(error) : error;
      } finally {
        await this.#end();
      }
    });
  }

  rollback(): Promise<void> {
    return this.#inTurn(() => {
      this.#closed = true;
      return this.#end();
    });
  }

  protected override async send<T>(
    documents: readonly Document[],
    request: (options: SessionOption) => Promise<T>,
  ): Promise<T> {
    this.#assertSerializable(documents);
    return this.#request(() => request({ session: this.#session }));
  }

  protected override async *stream(
    documents: readonly Document[],
    open: (options: SessionOption) => AbstractCursor<Document>,
  ): AsyncIterable<Document> {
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
      this.#openCursors.delete(cursor);
      await this.#inTurn(() => cursor.close());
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
        this.#firstFailure = { error };
        await this.#end();
        throw error;
      }
    });
  }

  #assertUsable(): void {
    if (this.#firstFailure !== undefined) throw statementFailedError(this.#firstFailure.error);
    if (this.#closed) throw transactionClosedError();
  }

  /** Finds a value that isn't BSON before anything is sent. The same error raised later could come from a reply, or from the second batch of an insert. */
  #assertSerializable(documents: readonly Document[]): void {
    for (const document of documents) BSON.serialize(document, this.db.bsonOptions);
  }

  /** MongoDB keeps the cursor of an unfinished stream open after the transaction ends. */
  async #closeCursors(): Promise<void> {
    for (const cursor of this.#openCursors) await cursor.close();
  }

  /** Aborts the transaction unless a commit was attempted. An abort that doesn't arrive is no error, because the server then ends the transaction at its time limit. */
  async #end(): Promise<void> {
    await this.#closeCursors();
    await this.#session.endSession().catch(() => undefined);
  }
}
