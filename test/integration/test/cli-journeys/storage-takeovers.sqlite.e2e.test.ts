/**
 * A new model, field or enum member stored where one the same change removes was (SQLite).
 *
 * Nothing pairs the removed one with the new one, so each command asks about the removed one. Each journey runs once through `migration plan` and `db migrate`, and once through `db update`, and is followed to the end with each answer: `--rename` keeps the data for the new one, and `--delete` lets it go, so the new one starts empty. Between two contracts of the same storage, `migration plan` writes no migration for `--rename` and refuses `--delete` with a route in two migrations. The scenarios are in `utils/storage-takeover-journeys.ts`.
 */

import { describe, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import { timeouts } from '../utils/journey-test-helpers';
import {
  enumTakeoverJourney,
  fieldTakeoverJourney,
  identicalSwapJourney,
  modelTakeoverJourney,
  modelTakeoverWithNewColumnJourney,
  requiredEnumTakeoverJourney,
  roleJourney,
} from '../utils/storage-takeover-journeys';
import { COMMANDS, sqliteJourney } from '../utils/stored-name-journeys';

const TEXT_TYPE = '  @@type("sqlite/text@1")\n';
const ANSWERS = ['rename', 'delete'] as const;

withTempDir(({ createTempDir }) => {
  describe.each(COMMANDS)('Storage takeovers (SQLite) with %s', (command) => {
    it.each(ANSWERS)(
      'asks about a removed model whose table a new model takes, answered with --%s',
      async (answer) => {
        await modelTakeoverJourney(sqliteJourney(createTempDir, command), answer);
      },
      timeouts.spinUpPpgDev,
    );

    it.each(ANSWERS)(
      'asks about a removed model whose table a new model with another column takes, answered with --%s',
      async (answer) => {
        await modelTakeoverWithNewColumnJourney(sqliteJourney(createTempDir, command), answer, {
          label: 'Add column age on accounts',
          operationClass: 'additive',
        });
      },
      timeouts.spinUpPpgDev,
    );

    it.each(ANSWERS)(
      'asks about a removed field whose column a new field takes, answered with --%s',
      async (answer) => {
        await fieldTakeoverJourney(sqliteJourney(createTempDir, command), answer, [
          { label: 'Rename column n on users to prisma_deleted_n', operationClass: 'widening' },
          { label: 'Add column n on users', operationClass: 'additive' },
          { label: 'Drop column "prisma_deleted_n" from "users"', operationClass: 'destructive' },
        ]);
      },
      timeouts.spinUpPpgDev,
    );

    it.each(ANSWERS)(
      'asks about a removed enum member whose stored value a new member takes, answered with --%s',
      async (answer) => {
        await enumTakeoverJourney(sqliteJourney(createTempDir, command), answer, TEXT_TYPE);
      },
      timeouts.spinUpPpgDev,
    );

    it.each(['V', 'N'] as const)(
      'plans --rename Role.A:Role.%s when a new member stores the old value of Role.A',
      async (renamedTo) => {
        await roleJourney(sqliteJourney(createTempDir, command), renamedTo, TEXT_TYPE);
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe.each(COMMANDS)(
    'Storage takeovers (SQLite) with %s, a swap of identical storage',
    (command) => {
      it(
        'is refused by db update and reported as no change by migration plan',
        async () => {
          await identicalSwapJourney(sqliteJourney(createTempDir, command));
        },
        timeouts.spinUpPpgDev,
      );
    },
  );

  describe('Storage takeovers (SQLite) with db update, a required enum column', () => {
    it(
      'stops the apply of --delete at its check while rows hold the removed value',
      async () => {
        await requiredEnumTakeoverJourney(sqliteJourney(createTempDir, 'db update'), TEXT_TYPE);
      },
      timeouts.spinUpPpgDev,
    );
  });
});
