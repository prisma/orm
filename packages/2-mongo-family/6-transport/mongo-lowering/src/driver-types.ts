import type { ControlDriverInstance } from '@internal/framework-components/control';
import type { AnyMongoDdlWireCommand, AnyMongoDmlWireCommand } from '@internal/mongo-wire';

export interface MongoQueryable {
  execute<Row>(wireCommand: AnyMongoDmlWireCommand): AsyncIterable<Row>;
  run(wireCommand: AnyMongoDdlWireCommand): Promise<void>;
}

/**
 * An open transaction. Its requests are sent one at a time, in the order they reach it; a row stream waits its turn again for each batch, so other statements can run between two batches.
 *
 * The first statement that fails after it was sent ends the transaction. It rejects with MongoDB's error, and every later statement and `commit()` reject with `DRIVER.TRANSACTION_ROLLED_BACK`, whose `cause` is that error. On a standalone server, the first statement rejects with `DRIVER.TRANSACTION_UNSUPPORTED`.
 *
 * After `commit()` or `rollback()`, a statement, the next batch of an open row stream and `commit()` reject with `RUNTIME.TRANSACTION_CLOSED`, unless a statement had failed or `rollback` was given a failure.
 */
export interface MongoTransaction extends Pick<MongoQueryable, 'execute'> {
  /** Waits for the statements that reached the transaction before it. Rejects with `DRIVER.TRANSACTION_ROLLED_BACK` when the transaction has been rolled back, and sends nothing. */
  waitForStatements(): Promise<void>;
  /** Waits for the statements that reached the transaction before it, commits, and ends the session. Rejects with `DRIVER.TRANSACTION_ROLLED_BACK` when nothing was stored. After any other error the transaction may have been stored. */
  commit(): Promise<void>;
  /**
   * Aborts and ends the session. Never rejects, and does nothing after a commit attempt or an abort.
   *
   * With `failure`, the error of a transaction callback, later work rejects with `DRIVER.TRANSACTION_ROLLED_BACK` and not with `RUNTIME.TRANSACTION_CLOSED`. The `cause` is the error of the first failed statement, or `failure.error` if no statement had failed.
   */
  rollback(failure?: { readonly error: unknown }): Promise<void>;
}

export interface MongoDriver<TBinding = void> extends MongoQueryable {
  connect(binding: TBinding): Promise<void>;
  /** Opens a transaction without sending anything. The caller ends it with `commit()` or `rollback()`. */
  beginTransaction(): Promise<MongoTransaction>;
  close(): Promise<void>;
}

/** A connection the command line uses. The MongoDB adapter also needs its `db`: type a driver you write as `MongoControlDriverWithDb` from `@prisma/orm-target-mongo/adapter/control`. */
export interface MongoControlDriverInstance
  extends ControlDriverInstance<'mongo', 'mongo'>,
    MongoQueryable {}
