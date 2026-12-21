import { beforeAll, describe, expect, it } from 'vitest';
import { timeouts, withPostgresPort } from '../_harness/postgres';
import type { Contract } from './fixtures/postgres/generated/contract';
import contractJson from './fixtures/postgres/generated/contract.json' with { type: 'json' };
import { expectKnownOutcome, type Outcome, outcomeOf } from './known-failure';

describe('Postgres ORM calls known to fail', { timeout: timeouts.spinUpPpgDev, retry: 0 }, () => {
  describe('a TimeTemporal value the database rounds up to 24:00:00', () => {
    let created: Outcome;
    let read: Outcome;

    beforeAll(async () => {
      await withPostgresPort<Contract>({ contractJson }, async ({ db }) => {
        created = await outcomeOf(() =>
          db.public.Shift.create({ id: 1, startsAt: Temporal.PlainTime.from('23:59:59.5') }),
        );
        expect(await db.public.Shift.select('id').all()).toEqual([{ id: 1 }]);
        read = await outcomeOf(() => db.public.Shift.select('id', 'startsAt').all());
      });
    }, timeouts.spinUpPpgDev);

    it.fails('is returned by the create that stores it, and read back', () => {
      expectKnownOutcome(
        { value: { created, read } },
        {
          today: {
            value: {
              created: { error: 'RUNTIME.DECODE_FAILED' },
              read: { error: 'RUNTIME.DECODE_FAILED' },
            },
          },
          expected: {
            value: {
              created: expect.anything(),
              read: { value: [{ id: 1, startsAt: expect.anything() }] },
            },
          },
        },
      );
    });
  });
});
