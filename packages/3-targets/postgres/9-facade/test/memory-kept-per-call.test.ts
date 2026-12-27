import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { timeouts } from '@repo/test-utils';
import { expect, it } from 'vitest';

const script = fileURLToPath(new URL('./support/memory-kept-per-call.mjs', import.meta.url));

/** Before calls stopped leaving hidden classes behind, each kept 8,000 bytes or more. Now each keeps 10 to 60. */
const allowedBytesPerCall = 500;

/** What pg itself keeps of a statement, without its rows. With the 50 rows of the test, that was about 13,000 bytes. */
const allowedBytesPerStatement = 4_000;

const nodeOptions = [
  // Without this flag, V8 may allocate objects of the call in long-lived memory because earlier ones survived a while during warm-up, which hides whether anything refers to them.
  '--no-allocation-site-pretenuring',
  // V8 allocates a function that is assigned straight to a property in long-lived memory until it optimises the code around it, which may take seconds or never happen. Without optimisation the numbers are the same in every run.
  '--no-opt',
  '--no-maglev',
];

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
}

const calls = [
  'read',
  'write',
  'transaction',
  'transactionWithTimeout',
  'include',
  'nestedCreate',
  'sqlBuilderLoop',
  'aggregate',
  'groupedAggregate',
];
const statementsOnPg = ['driverQueryAll', 'driverQuery', 'driverExecute'];

// The script measures the built packages, so run `pnpm build` after a change to the source.
it('keeps nothing of a finished call, and no rows of a finished statement, in long-lived memory', {
  timeout: timeouts.repeatedScriptRuns,
}, async () => {
  const { stdout } = await promisify(execFile)(process.execPath, [...nodeOptions, script], {
    env: { PATH: process.env['PATH'] },
  });
  const windows: Record<string, number[]> = JSON.parse(stdout);

  expect(Object.keys(windows)).toEqual([...calls, ...statementsOnPg]);
  for (const [name, bytesPerCall] of Object.entries(windows)) {
    expect(
      bytesPerCall.length,
      `${name}: a full garbage collection ran in all but ${bytesPerCall.length} windows, so there is too little to measure`,
    ).toBeGreaterThanOrEqual(2);
    expect(
      median(bytesPerCall),
      `${name}: bytes of long-lived memory each call keeps until a full garbage collection. The causes, and what to write instead, are under "What a call may leave behind" in docs/architecture docs/subsystems/4. Runtime & Middleware Framework.md. This measures the built packages: run pnpm build after a change to the source.`,
    ).toBeLessThan(statementsOnPg.includes(name) ? allowedBytesPerStatement : allowedBytesPerCall);
  }
});
