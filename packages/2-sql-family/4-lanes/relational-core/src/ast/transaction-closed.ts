import { runtimeError } from '@internal/framework-components/runtime';

/** For a result that is read after its transaction has ended. Its rows come from the database, or from a middleware that answered without sending the statement. A driver throws it for a query that was closed with its transaction before all rows had arrived. */
export function resultAfterTransactionClosedError(): Error {
  return Object.assign(
    runtimeError(
      'RUNTIME.TRANSACTION_CLOSED',
      'The transaction ended before the result of this statement was read. The statement may have been sent, so check whether its changes are stored. Consume query results and await execute calls before the transaction ends.',
      {},
    ),
    {
      why: 'The transaction ended while this result was still being read: its callback returned, commit() or rollback() was called, it timed out, its connection was released, or a nested transaction in it could not be rolled back.',
      nextActions: [
        {
          kind: 'user-choice' as const,
          label:
            'If the statement writes, check whether its changes are stored before you send it again. They are when the transaction was committed.',
        },
        {
          kind: 'edit-file' as const,
          label:
            'Await every write, and read every query to its end, before the transaction ends: before the callback of transaction() returns, or before you call commit() or rollback().',
        },
      ],
    },
  );
}
