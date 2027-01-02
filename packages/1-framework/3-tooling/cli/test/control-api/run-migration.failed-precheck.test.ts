/**
 * A check that fails before an operation runs: the run failure names the check and says whether the space had a signature, so the advice can tell a replay on an adopted database from drift.
 */
import type {
  ControlDriverInstance,
  ControlFamilyInstance,
} from '@internal/framework-components/control';
import { failedPrecheckWhy, migrationRunnerFailure } from '@internal/framework-components/control';
import { blindCast } from '@internal/utils/casts';
import { InvariantError } from '@internal/utils/invariant-error';
import { describe, expect, it } from 'vitest';
import { withSignatureAfterRun } from '../../src/control-api/operations/run-migration';
import { APP_HASH, failureOf } from './run-migration-harness';

const failedCheck = {
  operationId: 'column.x',
  phase: 'precheck',
  description: 'ensure column "x" is missing',
} as const;

const precheckFailed = migrationRunnerFailure(
  'MIGRATION.PRECHECK_FAILED',
  'Operation column.x failed during precheck: ensure column "x" is missing',
  { why: failedPrecheckWhy(failedCheck), meta: { failingSpace: 'app', failedCheck } },
);

describe('runMigration, a check that failed before an operation', () => {
  it('names the check, and says the plan does not start from a signature when its origin is none', async () => {
    expect((await failureOf(precheckFailed, null))?.failedPrecheck).toEqual({
      operationId: 'column.x',
      description: 'ensure column "x" is missing',
      planStartsFromSignature: false,
    });
  });

  it('says the plan starts from a signature when it has an origin', async () => {
    expect(
      (await failureOf(precheckFailed, { storageHash: APP_HASH }))?.failedPrecheck,
    ).toMatchObject({ planStartsFromSignature: true });
  });

  it('names the check from the typed fact, whatever the runner wrote in its why', async () => {
    expect(
      (
        await failureOf(
          migrationRunnerFailure(precheckFailed.code, precheckFailed.message, {
            why: 'Renaming would overwrite values.',
            meta: precheckFailed.meta,
          }),
          null,
        )
      )?.failedPrecheck,
    ).toEqual({
      operationId: 'column.x',
      description: 'ensure column "x" is missing',
      planStartsFromSignature: false,
    });
  });
});

describe('withSignatureAfterRun, for a plan without an origin', () => {
  /** What the facts say once the run has left `signed` with a signature, or once reading one fails. */
  async function startsFromSignature(failingSpace: string, signed: readonly string[] | Error) {
    const facts = await withSignatureAfterRun(
      {
        failedPrecheck: {
          operationId: failedCheck.operationId,
          description: failedCheck.description,
          planStartsFromSignature: false,
        },
      },
      migrationRunnerFailure(precheckFailed.code, precheckFailed.message, {
        meta: { failingSpace, failedCheck },
      }),
      {
        driver: blindCast<
          ControlDriverInstance<'sql', 'postgres'>,
          'the family below never uses the driver'
        >({}),
        familyInstance: blindCast<
          ControlFamilyInstance<'sql', unknown>,
          'only the signature is read'
        >({
          readSignature: async ({ space }: { readonly space: string }) => {
            if (signed instanceof Error) throw signed;
            return signed.includes(space) ? { storageHash: APP_HASH } : null;
          },
        }),
      },
    );
    return facts.failedPrecheck?.planStartsFromSignature;
  }

  it.each(['app', 'audit'])('counts the signature the run wrote in space %s', async (space) => {
    expect(await startsFromSignature(space, [space])).toBe(true);
  });

  it('does not count the signature of another space', async () => {
    expect(await startsFromSignature('audit', ['app'])).toBe(false);
  });

  it('leaves the facts as they are when the signature cannot be read', async () => {
    expect(await startsFromSignature('app', new Error('connection closed'))).toBe(false);
  });

  it('passes on a bug found while the signature is read', async () => {
    await expect(startsFromSignature('app', new InvariantError('broken'))).rejects.toThrow(
      'broken',
    );
  });
});
