import { describe, expect, it } from 'vitest';
import {
  errorContractTypesModuleMissing,
  errorMigrationModuleMissing,
} from '../../src/utils/cli-errors';
import { editFileAction } from '../../src/utils/next-actions';

describe('the errors for a config that names no generated-file module', () => {
  it.each([
    [
      'contract.typesModule',
      errorContractTypesModuleMissing(),
      "a module that exports the framework's and family's contract types",
    ],
    [
      'migrations.module',
      errorMigrationModuleMissing(),
      "the module that exports the target's migration helpers",
    ],
  ])(
    'say what to do with a hand-assembled config and with a database package too old to set %s',
    (member, error, exported) => {
      expect(error.nextActions).toEqual([
        editFileAction(
          `A config assembled by hand sets \`${member}\` to ${exported}. If the config comes from the \`defineConfig\` of the package for your database, that package is older than this requirement: upgrade it to a release that sets the member.`,
        ),
      ]);
    },
  );
});
