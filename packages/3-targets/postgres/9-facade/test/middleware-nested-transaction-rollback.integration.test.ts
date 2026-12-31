import { setTimeout as delay } from 'node:timers/promises';
import type { SqlMiddleware } from '@internal/sql-runtime';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  auditInNestedTransaction,
  hasParam,
  inBeforeEncode,
  transactionNow,
  undoneAudit,
  useAuditDatabase,
} from './middleware-nested-transaction-fixtures';

describe('a nested transaction that a middleware hook opens and that rolls back, on postgres', () => {
  const { clientWith, inTransaction, insert, stored } = useAuditDatabase();

  describe('does not undo a write that was reported as done, when it is rolled back', () => {
    let started: Promise<void>[] = [];
    beforeEach(() => {
      started = [];
    });
    const startUndoneAudit = (tx: Parameters<typeof undoneAudit>[0], ms: number) => {
      const audit = undoneAudit(tx, ms).then(() => {});
      started.push(audit);
      return audit;
    };

    it.each<[string, SqlMiddleware[]]>([
      [
        'not awaited, and the hook returns at once',
        [inBeforeEncode(() => void startUndoneAudit(transactionNow(), 10))],
      ],
      [
        'not awaited, and the hook goes on for a while',
        [
          inBeforeEncode(() => {
            void startUndoneAudit(transactionNow(), 25);
            return delay(8);
          }),
        ],
      ],
      [
        'awaited only for a limited time',
        [
          inBeforeEncode(async () => {
            await Promise.race([startUndoneAudit(transactionNow(), 25), delay(8)]);
          }),
        ],
      ],
      [
        'opened from a timer, while the hook of another middleware runs',
        [
          inBeforeEncode(() => {
            const tx = transactionNow();
            setTimeout(() => void startUndoneAudit(tx, 25), 2);
          }),
          inBeforeEncode(() => delay(8)),
        ],
      ],
      [
        'opened from a timer, while the hook still runs',
        [
          inBeforeEncode(() => {
            const tx = transactionNow();
            setTimeout(() => void startUndoneAudit(tx, 25), 2);
            return delay(8);
          }),
        ],
      ],
    ])('%s', async (_, middleware) => {
      await inTransaction(clientWith(...middleware), async (tx) => {
        await insert(tx, 1);
        expect(started).toHaveLength(1);
        await Promise.all(started);
      });
      expect(await stored()).toEqual({ users: [1], audits: 0 });
    });

    it('awaited, beside another write whose hook is slow', async () => {
      const db = clientWith(
        inBeforeEncode(() => undoneAudit(transactionNow(), 10).then(() => {}), hasParam(1)),
        inBeforeEncode(() => delay(5), hasParam(2)),
      );
      await inTransaction(db, (tx) => Promise.all([insert(tx, 2), insert(tx, 1)]));
      expect(await stored()).toEqual({ users: [1, 2], audits: 0 });
    });

    it('through a queue whose next job runs in the async context of the job before', async () => {
      const jobs: Array<() => Promise<unknown>> = [];
      let busy = false;
      const next = () => {
        const job = busy ? undefined : jobs.shift();
        if (job === undefined) return;
        busy = true;
        void job().then(() => {
          busy = false;
          next();
        });
      };
      const add = (job: () => Promise<unknown>) =>
        new Promise<void>((resolve, reject) => {
          jobs.push(() => job().then(() => resolve(), reject));
          next();
        });
      const db = clientWith(
        inBeforeEncode(async () => {
          const tx = transactionNow();
          await add(() => auditInNestedTransaction(tx));
          await delay(15);
        }, hasParam(1)),
        inBeforeEncode(() => {
          const tx = transactionNow();
          return add(() => undoneAudit(tx, 25));
        }, hasParam(2)),
      );
      await inTransaction(db, (tx) => Promise.all([insert(tx, 1), insert(tx, 2)]));
      expect(await stored()).toEqual({ users: [1, 2], audits: 1 });
    });
  });
});
