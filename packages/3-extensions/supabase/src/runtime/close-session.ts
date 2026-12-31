import type { RowsEnd } from '@internal/framework-components/runtime';
import type { RuntimeConnection } from '@internal/sql-runtime';
import type { FutureCase } from '@internal/utils/types';

/** Gives the session back only after an outcome that leaves it usable. After one that this version doesn't know, it is destroyed, because the connection could be broken. */
export function closeSession(
  session: Pick<RuntimeConnection, 'release' | 'destroy'>,
  end: RowsEnd,
): Promise<void> {
  switch (end.outcome) {
    case 'succeeded':
    case 'stopped':
      return session.release();
    case 'failed':
      return session.destroy(end.error);
    default: {
      const later: FutureCase = end.outcome;
      return session.destroy(
        new Error(
          `The connection was closed and not reused, because the reading of a query's rows ended with an outcome that this version of the Supabase extension does not know: "${later}".`,
        ),
      );
    }
  }
}
