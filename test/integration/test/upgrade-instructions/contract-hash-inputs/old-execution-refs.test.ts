import { afterAll, describe, expect, it } from 'vitest';
import { copyFixture, editFile, readTree, removeWorkDirs, runScript } from './test-helpers';

afterAll(removeWorkDirs);

const SNAPSHOT =
  'migrations/snapshots/10cdd020e0f2e31ec61d010c58b77fbed5fae1c1919e21839ba1d2bb82b6aef6/contract.json';

describe('a snapshot whose execution default refs have the keys from before 8.0.0-rc.13', () => {
  it('is refused, changing no file, with a pointer to the step that renames them', () => {
    const root = copyFixture('before', 'postgres-app');
    editFile(root, SNAPSHOT, (text) =>
      text.replace('"ref":{"entry":"user","field":"id"}', '"ref":{"column":"id","table":"user"}'),
    );
    const edited = readTree(root);
    const run = runScript(root);
    expect({ status: run.status, stdout: run.stdout, tree: readTree(root) }).toEqual({
      status: 1,
      stdout: '',
      tree: edited,
    });
    expect(run.stderr).toBe(
      `Changed no file, because:\n  ${SNAPSHOT}: its execution.mutations.defaults refs name "table" and "column" (user.id), the keys from before 8.0.0-rc.13, which "entry" and "field" replaced. Run the script of the 8.0.0-rc.12 to 8.0.0-rc.13 step \`execution-ref-entry-field\`, upgrades/8.0.0-rc.12-to-8.0.0-rc.13/scripts/execution-ref-entry-field/rename-execution-ref-keys.ts, from the project root, then run this script again\n`,
    );
  });
});
