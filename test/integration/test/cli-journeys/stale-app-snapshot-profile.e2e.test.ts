/**
 * A snapshot planned before a release changed the capabilities a target requires keeps the old profile under an unchanged storage hash. `db migrate --to <ref>` signs a new database with that snapshot, so `contract emit` gives it the emitted profile, and the database then passes `db verify`.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { computeProfileHash } from '@prisma/orm-framework/contract/hashing';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import {
  engineError,
  parseJsonOutput,
  planMigrationAndSelfEmit,
  runContractEmit,
  runDbVerify,
  runMigrate,
  runMigrationCheck,
  runRef,
  setupJourney,
  timeouts,
  useDevDatabase,
} from '../utils/journey-test-helpers';

interface SnapshotProfile {
  requiredCapabilities: string[];
  profileHash: string;
}

function makeSnapshotProfileStale(snapshotDir: string): SnapshotProfile {
  const jsonPath = join(snapshotDir, 'contract.json');
  const dtsPath = join(snapshotDir, 'contract.d.ts');
  const contract = JSON.parse(readFileSync(jsonPath, 'utf-8')) as SnapshotProfile;
  const current = contract.profileHash;
  const requiredCapabilities = contract.requiredCapabilities.slice(1);
  const profileHash = computeProfileHash({ requiredCapabilities });
  writeFileSync(
    jsonPath,
    `${JSON.stringify({ ...contract, requiredCapabilities, profileHash })}\n`,
  );
  writeFileSync(dtsPath, readFileSync(dtsPath, 'utf-8').replace(current, profileHash));
  return { requiredCapabilities, profileHash };
}

withTempDir(({ createTempDir }) => {
  describe('a snapshot with a stale profile', () => {
    const db = useDevDatabase();

    it(
      'is given the emitted profile by contract emit, so a database migrated to a ref passes verify',
      async () => {
        const ctx = setupJourney({ connectionString: db.connectionString, createTempDir });

        expect((await runContractEmit(ctx)).exitCode, 'emit').toBe(0);
        const plan = await planMigrationAndSelfEmit(ctx, ['--name', 'init', '--json']);
        expect(plan.exitCode, 'plan init').toBe(0);
        const storageHash = parseJsonOutput<{ to: string }>(plan).to;
        expect((await runRef(ctx, ['set', 'deploy', storageHash])).exitCode, 'ref set').toBe(0);

        const snapshotDir = join(ctx.testDir, 'migrations', 'snapshots', storageHash);
        const plannedDts = readFileSync(join(snapshotDir, 'contract.d.ts'), 'utf-8');
        const stale = makeSnapshotProfileStale(snapshotDir);

        const emit = await runContractEmit(ctx, ['--json']);
        expect(emit.exitCode, 'emit after the release').toBe(0);
        const check = await runMigrationCheck(ctx);
        expect(check.exitCode, `migration check: ${check.stderr}`).toBe(0);

        const migrate = await runMigrate(ctx, ['--to', 'deploy']);
        expect(migrate.exitCode, `db migrate --to deploy: ${migrate.stderr}`).toBe(0);
        const verify = await runDbVerify(ctx);
        expect(verify.exitCode, `db verify: ${verify.stderr}`).toBe(0);

        const emitted = JSON.parse(
          readFileSync(join(ctx.outputDir, 'contract.json'), 'utf-8'),
        ) as SnapshotProfile;
        expect(parseJsonOutput(emit)).toMatchObject({
          rewrittenSnapshot: {
            dir: snapshotDir,
            previousProfileHash: stale.profileHash,
            profileHash: emitted.profileHash,
          },
        });
        expect(JSON.parse(readFileSync(join(snapshotDir, 'contract.json'), 'utf-8'))).toMatchObject(
          {
            requiredCapabilities: emitted.requiredCapabilities,
            profileHash: emitted.profileHash,
          },
        );
        const snapshotDts = readFileSync(join(snapshotDir, 'contract.d.ts'), 'utf-8');
        expect(snapshotDts).toContain(`ProfileHashBase<'${emitted.profileHash}'>`);
        expect(snapshotDts).toBe(plannedDts);
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('a snapshot with a stale profile, in a form from before 8.0.0-rc.13', () => {
    const db = useDevDatabase();

    it(
      'is left alone by contract emit, which warns that db migrate --to <ref> refuses it, says how to repair it, and still exits 0',
      async () => {
        const ctx = setupJourney({ connectionString: db.connectionString, createTempDir });

        expect((await runContractEmit(ctx)).exitCode, 'emit').toBe(0);
        const plan = await planMigrationAndSelfEmit(ctx, ['--name', 'init', '--json']);
        expect(plan.exitCode, 'plan init').toBe(0);
        const storageHash = parseJsonOutput<{ to: string }>(plan).to;
        expect((await runRef(ctx, ['set', 'deploy', storageHash])).exitCode, 'ref set').toBe(0);
        const snapshotDir = join(ctx.testDir, 'migrations', 'snapshots', storageHash);
        makeSnapshotProfileStale(snapshotDir);
        const jsonPath = join(snapshotDir, 'contract.json');
        const contract = JSON.parse(readFileSync(jsonPath, 'utf-8'));
        writeFileSync(
          jsonPath,
          `${JSON.stringify({
            ...contract,
            execution: {
              ...contract.execution,
              mutations: {
                defaults: [
                  {
                    ref: { namespace: 'public', table: 'user', column: 'id' },
                    onCreate: { kind: 'generator', id: 'uuidv4' },
                  },
                ],
              },
            },
          })}\n`,
        );
        const before = readFileSync(jsonPath, 'utf-8');

        const emit = await runContractEmit(ctx, ['--json']);
        const human = await runContractEmit(ctx);

        expect(emit.exitCode, `emit: ${emit.stderr}`).toBe(0);
        expect(human.exitCode, `emit: ${human.stderr}`).toBe(0);
        const terminal = emit.json.at(-1);
        expect(terminal?.kind === 'result' && terminal.envelope).toMatchObject({
          ok: true,
          diagnostics: [
            {
              code: 'MIGRATION.CONTRACT_SNAPSHOT_PROFILE_NOT_UPDATED',
              severity: 'warn',
              why: expect.stringMatching(
                /^It fails validation: .*ref\.entry.*\. Commands that read the snapshot, such as db migrate --to <ref>, refuse it\.$/,
              ),
              nextActions: [
                {
                  kind: 'user-choice',
                  label: expect.stringMatching(/^Bring the snapshot to this release's form/),
                },
              ],
              meta: {
                snapshot: `migrations/snapshots/${storageHash}`,
                kind: 'fails-validation',
                reason: expect.stringMatching(/^It fails validation: .*ref\.entry/),
              },
            },
          ],
        });
        expect(human.stderr).toContain(`migrations/snapshots/${storageHash}`);
        expect(parseJsonOutput(emit)).not.toHaveProperty('rewrittenSnapshot');
        expect(readFileSync(jsonPath, 'utf-8')).toBe(before);

        const migrate = await runMigrate(ctx, ['--to', 'deploy', '--json']);
        expect(migrate.exitCode, 'db migrate --to deploy').not.toBe(0);
        expect(engineError(migrate)).toMatchObject({
          code: 'CONTRACT.VALIDATION_FAILED',
        });
      },
      timeouts.spinUpPpgDev,
    );
  });
});
