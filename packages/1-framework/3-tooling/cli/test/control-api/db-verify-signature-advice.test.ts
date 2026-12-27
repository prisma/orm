import { blindCast } from '@internal/utils/casts';
import { ok } from '@internal/utils/result';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { ExecuteDbVerifyOptions } from '../../src/control-api/operations/db-verify';
import { chooseAction } from '../../src/utils/next-actions';

const SIGNATURE = 'a'.repeat(64);
const EXPECTED = 'b'.repeat(64);

vi.mock('../../src/control-api/operations/contract-space-aggregate-loader', () => ({
  buildContractSpaceAggregate: async () => ok({ app: { spaceId: 'app' }, extensions: [] }),
}));

vi.mock('@internal/migration-tools/aggregate-verification', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyMigration: () =>
    ok({
      signatureCheck: {
        perSpace: new Map([
          ['app', { kind: 'hashMismatch', signatureHash: SIGNATURE, expected: EXPECTED }],
        ]),
        orphanSignatures: [],
      },
      schemaCheck: { perSpace: new Map(), unclaimed: [] },
    }),
}));

function verifyOptions(
  invocation: ExecuteDbVerifyOptions<'sql', 'postgres'>['invocation'],
): ExecuteDbVerifyOptions<'sql', 'postgres'> {
  return blindCast<
    ExecuteDbVerifyOptions<'sql', 'postgres'>,
    'the mocked verifier reads only the signature rows'
  >({
    driver: {},
    familyInstance: { readAllSignatures: async () => new Map() },
    contract: {},
    migrationsDir: 'migrations',
    targetId: 'postgres',
    extensions: [],
    frameworkComponents: [],
    mode: 'lenient',
    skipSchema: true,
    skipSignature: false,
    invocation,
  });
}

describe('executeDbVerify signature advice', () => {
  afterAll(() => {
    vi.doUnmock('../../src/control-api/operations/contract-space-aggregate-loader');
    vi.doUnmock('@internal/migration-tools/aggregate-verification');
    vi.resetModules();
  });

  it.each([
    {
      case: 'db.connection in the config has no value',
      invocation: {
        cwd: '/work',
        configPath: undefined,
        dbGiven: false,
        configLacksConnection: true,
      },
      update: '{bin} db update --db <url>',
    },
    {
      case: 'db.connection in the config has a value and the run was not given --db',
      invocation: { cwd: '/work', configPath: undefined, dbGiven: false },
      update: '{bin} db update',
    },
  ])(
    'advises $update for an application signature off its contract when $case',
    async ({ invocation, update }) => {
      vi.resetModules();
      const { executeDbVerify } = await import('../../src/control-api/operations/db-verify');
      const result = await executeDbVerify(verifyOptions(invocation));

      expect(result).toMatchObject({
        ok: true,
        value: {
          signatureDrift: {
            nextActions: [
              chooseAction(
                `If this contract is the one the database should be at, and the database's change policy permits reconcile, run \`${update}\` to advance the contract signature.`,
              ),
              chooseAction('Or roll the database back to the recorded hash.'),
            ],
          },
        },
      });
    },
  );
});
