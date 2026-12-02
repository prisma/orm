import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'pathe';
import { afterAll, describe, expect, it } from 'vitest';
import { copyFixture, fixtureTree, readTree, removeWorkDirs, runScript } from './test-helpers';

afterAll(removeWorkDirs);

const STORED_STORAGE_HASH = 'e1916bd73bb2388302d81a1eaa17125c0cedb6ce47b489a7adeeb41c2ef50ebf';
const STALE_HASH = 'c'.repeat(64);
const INTERMEDIATE_HEADING =
  'Intermediate contracts, left as they are. Each sits beside the `migration.ts` of a data migration, which reads it to type its queries. Their hashes are not the ones their content gives, or their execution default refs have the keys from before 8.0.0-rc.13, but only that `migration.ts` reads them, and it is not run again after this upgrade, so the script does not change them:';

function staleContract(root: string): string {
  return readFileSync(join(root, 'src/prisma/contract.json'), 'utf8').replace(
    STORED_STORAGE_HASH,
    STALE_HASH,
  );
}

describe('a stale intermediate contract beside the migration.ts of a migration', () => {
  const root = copyFixture('before', 'postgres-app');
  const intermediate = 'migrations/app/20260302T1000_add_phone/intermediate.json';
  const text = staleContract(root);
  writeFileSync(join(root, intermediate), text);
  const first = runScript(root);
  const afterFirst = readTree(root);
  const second = runScript(root);
  const { [intermediate]: left, ...rest } = readTree(root);

  it('is left unchanged and listed as an intermediate contract, and the run exits 0', () => {
    expect({
      status: first.status,
      stderr: first.stderr,
      left: afterFirst[intermediate],
    }).toEqual({ status: 0, stderr: '', left: text });
    expect(first.stdout).toContain(`${INTERMEDIATE_HEADING}\n  ${intermediate}\n`);
  });

  it('is left unchanged again on a second run, which also exits 0', () => {
    expect({
      status: second.status,
      stderr: second.stderr,
      left,
      rest,
    }).toEqual({ status: 0, stderr: '', left: text, rest: fixtureTree('after', 'postgres-app') });
    expect(second.stdout).toBe(
      `Every stored hash already has the value this release computes; nothing changed.\n${INTERMEDIATE_HEADING}\n  ${intermediate}\n`,
    );
  });
});

describe('a stale contract in a migration directory with no migration.ts beside it', () => {
  it('is reported as left unchanged and makes the script exit 1', () => {
    const root = copyFixture('before', 'postgres-app');
    const migration = 'migrations/app/20260302T1000_add_phone';
    const contract = `${migration}/other.json`;
    const text = staleContract(root);
    writeFileSync(join(root, contract), text);
    rmSync(join(root, migration, 'migration.ts'));
    const run = runScript(root);
    expect({ status: run.status, left: readTree(root)[contract] }).toEqual({
      status: 1,
      left: text,
    });
    expect(run.stderr).toContain(
      `Left unchanged:\n  ${contract}: its storage hash "${STALE_HASH}"`,
    );
    expect(run.stdout).not.toContain('Intermediate contracts');
  });
});
