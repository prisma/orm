import { describe, expect, it } from 'vitest';
import { retryCommandFor } from '../../src/control-api/operations/ref-resolution';

describe('retryCommandFor', () => {
  const invocation = { cwd: '/work', configPath: undefined };
  const status = { invocation, commandName: 'migration status' };
  const migrate = { invocation, commandName: 'db migrate' };

  it.each([
    {
      args: { ...status, to: undefined },
      retry: '{bin} migration status --db <url>',
    },
    {
      args: { ...status, to: 'prod' },
      retry: '{bin} migration status --to prod --db <url>',
    },
    {
      args: { ...status, to: '@db' },
      retry: '{bin} migration status --to @db --db <url>',
    },
    {
      args: { ...migrate, rerunArgs: ['--to', 'prod', '--advance-ref', 'staging'] },
      retry: '{bin} db migrate --to prod --advance-ref staging --db <url>',
    },
    { args: { ...migrate, rerunArgs: [] }, retry: '{bin} db migrate --db <url>' },
    {
      args: { ...migrate, rerunArgs: ['--to', 'prod', '--permit-policy-change'] },
      retry: '{bin} db migrate --to prod --permit-policy-change --db <url>',
    },
    {
      args: {
        ...migrate,
        invocation: { cwd: '/work', configPath: 'staging.config.ts' },
        rerunArgs: ['--to', 'prod'],
      },
      retry: '{bin} db migrate --to prod --config staging.config.ts --db <url>',
    },
  ])('repeats the flags as given and asks for the database: $retry', ({ args, retry }) => {
    expect(retryCommandFor(args)).toBe(retry);
  });
});
