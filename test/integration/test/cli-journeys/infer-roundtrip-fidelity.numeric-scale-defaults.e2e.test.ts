/**
 * Infer -> Emit -> Sign -> Verify, then Init on an empty database, for defaults on numeric columns
 * whose scale PostgreSQL 15 and later accept outside 0..precision: a negative scale, which rounds to
 * tens or hundreds, and a scale above the precision, which holds only values below 1.
 */
import { copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { withClient } from '@repo/test-utils';
import stripAnsi from 'strip-ansi';
import { describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import {
  type EngineCommandResult,
  parseJsonOutput,
  runContractEmit,
  runContractInfer,
  runDbInit,
  runDbSign,
  runDbVerify,
  setupJourney,
  timeouts,
  useDevDatabase,
} from '../utils/journey-test-helpers';

const SCALED_DEFAULTS_SQL = `
CREATE TABLE "scaled_defaults" (
  "id"       integer PRIMARY KEY,
  "hundreds" numeric(5, -2) DEFAULT 12300,
  "tiny"     numeric(2, 5) DEFAULT 0.00012
);
`;

interface VerifyResult {
  readonly outcome: string;
  readonly spaces?: readonly { readonly warnings: readonly unknown[] }[];
}

/** The outcome of a `db verify --json` run and the schema warnings of every space. */
function verifyFindings(run: EngineCommandResult): {
  readonly outcome: string;
  readonly warnings: readonly unknown[] | undefined;
} {
  const verified = parseJsonOutput<VerifyResult>(run);
  return {
    outcome: verified.outcome,
    warnings: verified.spaces?.flatMap((space) => space.warnings),
  };
}

function output(run: EngineCommandResult): string {
  return `${stripAnsi(run.stderr)}\n${stripAnsi(run.stdout)}`;
}

withTempDir(({ createTempDir }) => {
  describe('Journey: infer -> emit -> sign -> verify of numeric defaults with an unusual scale', () => {
    const db = useDevDatabase({
      onReady: (cs) => withClient(cs, (client) => client.query(SCALED_DEFAULTS_SQL)),
    });
    const emptyDb = useDevDatabase();

    it(
      'infer prints each default as a number; the emitted contract signs, verifies, and applies to an empty database',
      async () => {
        const ctx = setupJourney({
          connectionString: db.connectionString,
          createTempDir,
          contractMode: 'psl',
        });

        const infer = await runContractInfer(ctx);
        expect(infer.exitCode, `contract infer\n${output(infer)}`).toBe(0);
        const fields = readFileSync(join(ctx.testDir, 'contract.prisma'), 'utf-8')
          .split('\n')
          .map((line) => line.trim().replace(/\s+/g, ' '))
          .filter((line) => /^(?:hundreds|tiny) /.test(line));
        expect(fields).toEqual([
          'hundreds Decimal(precision: 5, scale: -2)? @default(12300)',
          'tiny Decimal(precision: 2, scale: 5)? @default(0.00012)',
        ]);

        const emit = await runContractEmit(ctx);
        expect(emit.exitCode, `contract emit\n${output(emit)}`).toBe(0);

        const sign = await runDbSign(ctx);
        expect(sign.exitCode, `db sign\n${output(sign)}`).toBe(0);

        const verify = await runDbVerify(ctx, ['--strict', '--json']);
        expect(verify.exitCode, `db verify\n${output(verify)}`).toBe(0);
        expect(verifyFindings(verify), `db verify\n${output(verify)}`).toEqual({
          outcome: 'match',
          warnings: [],
        });

        const fresh = setupJourney({
          connectionString: emptyDb.connectionString,
          createTempDir,
          contractMode: 'psl',
        });
        copyFileSync(join(ctx.testDir, 'contract.prisma'), join(fresh.testDir, 'contract.prisma'));
        const freshEmit = await runContractEmit(fresh);
        expect(freshEmit.exitCode, `contract emit\n${output(freshEmit)}`).toBe(0);

        const init = await runDbInit(fresh);
        expect(init.exitCode, `db init\n${output(init)}`).toBe(0);

        const freshVerify = await runDbVerify(fresh, ['--strict', '--json']);
        expect(freshVerify.exitCode, `db verify\n${output(freshVerify)}`).toBe(0);
        expect(verifyFindings(freshVerify), `db verify\n${output(freshVerify)}`).toEqual({
          outcome: 'match',
          warnings: [],
        });
      },
      timeouts.spinUpPpgDev,
    );
  });
});
