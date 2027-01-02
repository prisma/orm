import { runtimeError } from '@internal/framework-components/runtime';

/** For a result that is read after its transaction has ended. Its rows come from the database, or from a middleware that answered without sending the statement. A driver throws it for a query that was closed with its transaction before all rows had arrived. */
export function resultAfterTransactionClosedError(): Error {
  return runtimeError(
    'RUNTIME.TRANSACTION_CLOSED',
    'The transaction ended before the result of this statement was read. The statement may have been sent, so check whether its changes are stored. Consume query results and await execute calls inside the transaction callback.',
    {},
  );
}
