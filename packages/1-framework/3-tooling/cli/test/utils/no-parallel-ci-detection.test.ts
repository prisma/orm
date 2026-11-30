import { execSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The CLI engine's `detectCI` is the single source of CI detection in this CLI: commands read it as `ctx.isCI`, and telemetry calls it on the environment the run was given. A raw `process.env.CI` read elsewhere would let one code path drift from the others, and would ignore `CI=false` and the CI services' own variables. The scan is a `git grep` over the workspace's `packages/**` source tree; only this test file may match.
 */
describe('no parallel CI detection', () => {
  it('finds no source-level `process.env.CI` / `process.env["CI"]` reads under packages/', () => {
    const repoRoot = resolve(__dirname, '../../../../../..');
    let out: string;
    try {
      out = execSync(
        // -E: extended regex; -n: line numbers; -I: skip binaries
        'git grep -EnI "process\\.env(\\.CI\\b|\\[\'CI\'\\]|\\[\\"CI\\"\\])" -- \'packages/**/*.ts\'',
        { cwd: repoRoot, encoding: 'utf-8' },
      );
    } catch (err) {
      const exitCode = (err as { status?: number }).status;
      if (exitCode === 1) {
        // git grep returns 1 when there are no matches; the rule is satisfied.
        return;
      }
      throw err;
    }
    const offending = out
      .split('\n')
      .filter((line) => line.length > 0)
      // The audit's own test file mentions the literal in its test name;
      // it's not a code-level read either.
      .filter(
        (line) =>
          !line.startsWith(
            'packages/1-framework/3-tooling/cli/test/utils/no-parallel-ci-detection.test.ts:',
          ),
      );
    expect(offending).toEqual([]);
  });
});
