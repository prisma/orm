import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { timeouts } from '@repo/test-utils';
import { expect, it } from 'vitest';

const script = fileURLToPath(new URL('./support/memory-kept-per-call.mjs', import.meta.url));

/** A finished query used to keep 8,000 bytes or more in use. Now it is about 20. */
const allowedBytesPerCall = 500;

// Without the flag, V8 may allocate objects of the call in long-lived memory because earlier ones survived a while during warm-up, which hides whether anything refers to them.
const nodeOptions = ['--no-allocation-site-pretenuring'];

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
}

// The script measures the built packages, so run `pnpm build` after a change to the source.
it('lets Node free the memory of a finished query', {
  timeout: timeouts.repeatedScriptRuns,
}, async () => {
  const { stdout } = await promisify(execFile)(process.execPath, [...nodeOptions, script], {
    env: { PATH: process.env['PATH'] },
  });
  const windows: Record<string, number[]> = JSON.parse(stdout);

  expect(Object.keys(windows)).toEqual([
    'read',
    'write',
    'transaction',
    'transactionWithTimeout',
    'include',
    'nestedCreate',
    'sqlBuilderLoop',
  ]);
  for (const [name, bytesPerCall] of Object.entries(windows)) {
    expect(
      bytesPerCall.length,
      `${name}: a full garbage collection ran in all but ${bytesPerCall.length} windows, so there is too little to measure`,
    ).toBeGreaterThanOrEqual(2);
    expect(
      median(bytesPerCall),
      `${name}: bytes that each finished query still keeps in use. The causes, and what to write instead, are under "How to let Node free the memory of a finished query" in docs/architecture docs/subsystems/4. Runtime & Middleware Framework.md. This measures the built packages: run pnpm build after a change to the source.`,
    ).toBeLessThan(allowedBytesPerCall);
  }
});
