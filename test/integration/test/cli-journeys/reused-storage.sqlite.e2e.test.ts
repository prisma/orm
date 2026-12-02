/**
 * A new model, field or enum member stored where one the same change removes was (SQLite).
 *
 * Nothing pairs the removed one with the new one, so each command asks about the removed one. Each journey runs once through `migration plan` and `db migrate`, and once through `db update`, and is followed to the end with each answer: `--rename` keeps the data for the new one, and `--delete` lets it go, so the new one starts empty. Between two contracts of the same storage, `migration plan` writes no migration for `--rename` and refuses `--delete` with a route in two migrations. The scenarios are in `utils/reused-storage-journeys.ts`.
 */

import { describe, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import { timeouts } from '../utils/journey-test-helpers';
import {
  identicalSwapJourney,
  removedVariantTableJourney,
  requiredReusedColumnJourney,
  requiredReusedStoredValueJourney,
  reusedColumnJourney,
  reusedIndexedColumnJourney,
  reusedKeyColumnJourney,
  reusedStoredValueJourney,
  reusedTableJourney,
  reusedTableWithNewColumnJourney,
  roleJourney,
} from '../utils/reused-storage-journeys';
import { COMMANDS, sqliteJourney } from '../utils/stored-name-journeys';

const TEXT_TYPE = '  @@type("sqlite/text@1")\n';
const ANSWERS = ['rename', 'delete'] as const;

withTempDir(({ createTempDir }) => {
  describe.each(COMMANDS)('Reused storage (SQLite) with %s', (command) => {
    it.each(ANSWERS)(
      'asks about a removed model whose table a new model takes, answered with --%s',
      async (answer) => {
        await reusedTableJourney(sqliteJourney(createTempDir, command), answer);
      },
      timeouts.spinUpPpgDev,
    );

    it.each(ANSWERS)(
      'asks about a removed model whose table a new model with another column takes, answered with --%s',
      async (answer) => {
        await reusedTableWithNewColumnJourney(sqliteJourney(createTempDir, command), answer, {
          label: 'Add column age on accounts',
          operationClass: 'additive',
        });
      },
      timeouts.spinUpPpgDev,
    );

    if (command === 'db update') {
      it(
        'asks about a removed field whose indexed column a new field takes by the field, though SQLite rebuilds the table to drop it',
        async () => {
          await reusedIndexedColumnJourney(sqliteJourney(createTempDir, command));
        },
        timeouts.spinUpPpgDev,
      );
    }

    it.each(ANSWERS)(
      'asks about a removed field whose column a new field takes, answered with --%s',
      async (answer) => {
        await reusedColumnJourney(sqliteJourney(createTempDir, command), answer, [
          { label: 'Drop column "n" from "users"', operationClass: 'destructive' },
          { label: 'Add column n on users', operationClass: 'additive' },
        ]);
      },
      timeouts.spinUpPpgDev,
    );

    it.each(ANSWERS)(
      'asks about a removed enum member whose stored value a new member takes, answered with --%s',
      async (answer) => {
        await reusedStoredValueJourney(sqliteJourney(createTempDir, command), answer, TEXT_TYPE);
      },
      timeouts.spinUpPpgDev,
    );

    it.each(ANSWERS)(
      'asks about a removed variant whose own table a new root model takes, answered with --%s',
      async (answer) => {
        await removedVariantTableJourney(sqliteJourney(createTempDir, command), answer);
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

    it(
      'refuses to drop a primary key column another table references, and keeps it with --rename',
      async () => {
        await reusedKeyColumnJourney(sqliteJourney(createTempDir, command));
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe.each(COMMANDS)(
    'Reused storage (SQLite) with %s, a swap of identical storage',
    (command) => {
      it(
        'is refused',
        async () => {
          await identicalSwapJourney(sqliteJourney(createTempDir, command));
        },
        timeouts.spinUpPpgDev,
      );
    },
  );

  describe('Reused storage (SQLite) with db update, a required enum column', () => {
    it(
      'stops the apply of --delete at its check while rows hold the removed value',
      async () => {
        await requiredReusedStoredValueJourney(
          sqliteJourney(createTempDir, 'db update'),
          TEXT_TYPE,
        );
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('Reused storage (SQLite) with db update, a required field', () => {
    it.each(['no default', 'default', 'enum', 'unique'] as const)(
      'says what --delete does to the new field with %s, and does it',
      async (variant) => {
        await requiredReusedColumnJourney(
          sqliteJourney(createTempDir, 'db update'),
          variant,
          TEXT_TYPE,
        );
      },
      timeouts.spinUpPpgDev,
    );
  });
});
