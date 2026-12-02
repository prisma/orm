import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'pathe';
import { afterAll, describe, expect, it } from 'vitest';
import {
  type Audience,
  copyFixture,
  editFile,
  fixtureTree,
  readTree,
  removeWorkDirs,
  repoRoot,
  runScript,
  SCRIPT_PATHS,
} from './test-helpers';

afterAll(removeWorkDirs);

const SNAPSHOT =
  'migrations/snapshots/10cdd020e0f2e31ec61d010c58b77fbed5fae1c1919e21839ba1d2bb82b6aef6/contract.json';
const SNAPSHOT_STORAGE_HASH = '10cdd020e0f2e31ec61d010c58b77fbed5fae1c1919e21839ba1d2bb82b6aef6';
const NEW_REF = '"ref":{"entry":"user","field":"id"}';
const OLD_REF = '"ref":{"column":"id","table":"user"}';
const REFS =
  'its execution.mutations.defaults refs name "table" and "column" (user.id), the keys from before 8.0.0-rc.13, which "entry" and "field" replaced';
const AUDIENCES = ['app', 'extension'] as const;

const renameScript = (audience: Audience) =>
  `upgrading/${audience}/upgrades/8.0.0-rc.12-to-8.0.0-rc.13/scripts/execution-ref-entry-field/rename-execution-ref-keys.ts`;

const refusal = (command: string) =>
  `Changed no file, because:\n  ${SNAPSHOT}: ${REFS}. Run the script of the 8.0.0-rc.12 to 8.0.0-rc.13 step \`execution-ref-entry-field\`, which renames the keys in every contract under a \`migrations\` folder, from the project root: \`node ${command}\`. Then run this script again\n`;

/** A contract no migration, ref or snapshot names, whose execution default refs have the keys from before 8.0.0-rc.13. */
function unnamedOldRefsContract(root: string): string {
  return readFileSync(join(root, SNAPSHOT), 'utf8')
    .replace(NEW_REF, OLD_REF)
    .replace(SNAPSHOT_STORAGE_HASH, 'c'.repeat(64));
}

describe.each(AUDIENCES)(
  'a snapshot whose execution default refs have the keys from before 8.0.0-rc.13, for the %s audience',
  (audience) => {
    it('is refused, changing no file, with the command that renames them', () => {
      const root = copyFixture('before', 'postgres-app');
      editFile(root, SNAPSHOT, (text) => text.replace(NEW_REF, OLD_REF));
      const edited = readTree(root);
      const run = runScript(root, audience);
      expect({
        status: run.status,
        stdout: run.stdout,
        stderr: run.stderr,
        tree: readTree(root),
      }).toEqual({
        status: 1,
        stdout: '',
        stderr: refusal(join(repoRoot, 'skills/prisma-8', renameScript(audience))),
        tree: edited,
      });
    });

    it('is refused with the command written from the project root when the skill is in the project', () => {
      const root = copyFixture('before', 'postgres-app');
      editFile(root, SNAPSHOT, (text) => text.replace(NEW_REF, OLD_REF));
      const skill = '.agents/skills/prisma-8';
      for (const script of [
        SCRIPT_PATHS[audience],
        join('skills/prisma-8', renameScript(audience)),
      ]) {
        const copy = join(root, skill, script.slice('skills/prisma-8/'.length));
        mkdirSync(dirname(copy), { recursive: true });
        cpSync(join(repoRoot, script), copy);
      }
      const run = spawnSync(
        process.execPath,
        [join(root, skill, SCRIPT_PATHS[audience].slice('skills/prisma-8/'.length)), root],
        { encoding: 'utf8' },
      );
      expect({ status: run.status, stderr: run.stderr }).toEqual({
        status: 1,
        stderr: refusal(`${skill}/${renameScript(audience)}`),
      });
    });
  },
);

describe('an intermediate contract whose execution default refs have the keys from before 8.0.0-rc.13', () => {
  it('is left as it is and listed as an intermediate contract, the project is upgraded, and the run exits 0', () => {
    const root = copyFixture('before', 'postgres-app');
    const intermediate = 'migrations/app/20260302T1000_add_phone/intermediate.json';
    const text = unnamedOldRefsContract(root);
    writeFileSync(join(root, intermediate), text);
    const run = runScript(root);
    const { [intermediate]: left, ...rest } = readTree(root);
    expect({ status: run.status, stderr: run.stderr, left, rest }).toEqual({
      status: 0,
      stderr: '',
      left: text,
      rest: fixtureTree('after', 'postgres-app'),
    });
    expect(run.stdout).toContain(`\n  ${intermediate}\n`);
  });
});

describe('a contract no migration, ref or snapshot names whose execution default refs have the keys from before 8.0.0-rc.13', () => {
  it('is left unchanged and reported, the project is upgraded, and the run exits 1', () => {
    const root = copyFixture('before', 'postgres-app');
    const fixture = 'test/fixtures/hand-made.json';
    const text = unnamedOldRefsContract(root);
    mkdirSync(join(root, dirname(fixture)), { recursive: true });
    writeFileSync(join(root, fixture), text);
    const run = runScript(root);
    const { [fixture]: left, ...rest } = readTree(root);
    expect({ status: run.status, left, rest }).toEqual({
      status: 1,
      left: text,
      rest: fixtureTree('after', 'postgres-app'),
    });
    expect(run.stderr).toContain(
      `Left unchanged:\n  ${fixture}: ${REFS}. It is not a snapshot, and no migration, ref or snapshot names its hashes, so the script leaves it alone. If Prisma emits it, emit it again with \`prisma contract emit\`; otherwise rename those keys to "entry" and "field"\n`,
    );
  });
});
