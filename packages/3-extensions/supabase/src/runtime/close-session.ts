import type { RuntimeConnection } from '@internal/sql-runtime';
import type { FutureCase, NonExhaustive } from '@internal/utils/types';

type RowsEnd = NonExhaustive<
  | { readonly outcome: 'succeeded' | 'stopped' }
  | { readonly outcome: 'failed'; readonly error: unknown },
  'outcome'
>;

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
        new Error(`The reading of the rows ended with an unknown outcome, "${later}".`),
      );
    }
  }
}
