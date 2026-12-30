import { describe, expect, it } from 'vitest';
import { retryCommandFor } from '../../src/control-api/operations/ref-resolution';

describe('retryCommandFor', () => {
  const status = { commandName: 'migration status' };
  const migrate = { commandName: 'db migrate' };

  it.each([
    {
      args: { ...status, to: undefined },
      retry: '{bin} migration status --db $DATABASE_URL',
    },
    {
      args: { ...status, to: 'prod' },
      retry: '{bin} migration status --to prod --db $DATABASE_URL',
    },
    {
      args: { ...status, to: '@db' },
      retry: '{bin} migration status --to @db --db $DATABASE_URL',
    },
    {
      args: { ...migrate, rerunArgs: ['--to', 'prod', '--advance-ref', 'staging'] },
      retry: '{bin} db migrate --to prod --advance-ref staging --db $DATABASE_URL',
    },
    { args: { ...migrate, rerunArgs: [] }, retry: '{bin} db migrate --db $DATABASE_URL' },
    {
      args: { ...migrate, rerunArgs: ['--to', 'prod', '--permit-policy-change'] },
      retry: '{bin} db migrate --to prod --permit-policy-change --db $DATABASE_URL',
    },
  ])('repeats the flags as given and asks for the database: $retry', ({ args, retry }) => {
    expect(retryCommandFor(args)).toBe(retry);
  });
});
