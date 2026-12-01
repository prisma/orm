/**
 * A new model, field or enum member stored where one the same change removes was (Postgres).
 *
 * The Postgres twin of `reused-storage.sqlite.e2e.test.ts`. Nothing pairs the removed one with the new one, so each command asks about the removed one. Each journey runs once through `migration plan` and `db migrate`, and once through `db update`, and is followed to the end with each answer: `--rename` keeps the data for the new one, and `--delete` lets it go, so the new one starts empty. Between two contracts of the same storage, `migration plan` writes no migration for `--rename` and refuses `--delete` with a route in two migrations. The scenarios are in `utils/reused-storage-journeys.ts`. Each journey has a database of its own.
 */

import { describe, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import { timeouts, useDevDatabase } from '../utils/journey-test-helpers';
import {
  reusedColumnWithCheckJourney,
  reusedKeyColumnRouteJourney,
} from '../utils/reused-storage-check-journeys';
import {
  identicalSwapJourney,
  removedVariantTableJourney,
  requiredReusedColumnJourney,
  requiredReusedStoredValueJourney,
  reusedColumnBesideCheckJourney,
  reusedColumnJourney,
  reusedKeyColumnJourney,
  reusedReferencedTableJourney,
  reusedStoredValueJourney,
  reusedTableCascadeReachesDroppedReferenceJourney,
  reusedTableDroppedReferenceJourney,
  reusedTableJourney,
  reusedTableWithDbFlagJourney,
  reusedTableWithNewColumnJourney,
  roleJourney,
} from '../utils/reused-storage-journeys';
import { COMMANDS, postgresJourney, type StoredNameJourney } from '../utils/stored-name-journeys';

const TEXT_TYPE = '  @@type("pg/text@1")\n';

interface Case {
  readonly name: string;
  readonly follow: (journey: StoredNameJourney) => Promise<void>;
}

const CASES: readonly Case[] = (['rename', 'delete'] as const).flatMap((answer) => [
  {
    name: `asks about a removed model whose table a new model takes, answered with --${answer}`,
    follow: (journey: StoredNameJourney) => reusedTableJourney(journey, answer),
  },
  {
    name: `asks about a removed model whose table a new model with another column takes, answered with --${answer}`,
    follow: (journey: StoredNameJourney) =>
      reusedTableWithNewColumnJourney(journey, answer, {
        label: 'Add column "age" to "accounts"',
        operationClass: 'additive',
      }),
  },
  {
    name: `asks about a removed field whose column a new field takes, answered with --${answer}`,
    follow: (journey: StoredNameJourney) =>
      reusedColumnJourney(journey, answer, [
        { label: 'Drop column "n" from "users"', operationClass: 'destructive' },
        { label: 'Add column "n" to "users"', operationClass: 'additive' },
      ]),
  },
  {
    name: `asks about a removed enum member whose stored value a new member takes, answered with --${answer}`,
    follow: (journey: StoredNameJourney) => reusedStoredValueJourney(journey, answer, TEXT_TYPE),
  },
  {
    name: `asks about a removed variant whose own table a new root model takes, answered with --${answer}`,
    follow: (journey: StoredNameJourney) => removedVariantTableJourney(journey, answer),
  },
]);

const OTHER_CASES: readonly Case[] = [
  ...(['V', 'N'] as const).map((renamedTo) => ({
    name: `plans --rename Role.A:Role.${renamedTo} when a new member stores the old value of Role.A`,
    follow: (journey: StoredNameJourney) => roleJourney(journey, renamedTo, TEXT_TYPE),
  })),
  {
    name: 'refuses a swap of identical storage',
    follow: identicalSwapJourney,
  },
  {
    name: 'refuses to drop a primary key column another table references, and keeps it with --rename',
    follow: reusedKeyColumnJourney,
  },
  {
    name: 'gives new values to a reused primary key column another table references through the route of its refusal',
    follow: reusedKeyColumnRouteJourney,
  },
  {
    name: 'drops the foreign key the change removes before deleting the rows it references',
    follow: reusedTableDroppedReferenceJourney,
  },
  {
    name: 'drops a foreign key the change removes that the delete reaches through a cascade before deleting the rows',
    follow: reusedTableCascadeReachesDroppedReferenceJourney,
  },
  {
    name: 'adds back the check of a reused enum column after --delete',
    follow: reusedColumnWithCheckJourney,
  },
];

withTempDir(({ createTempDir }) => {
  describe.each(COMMANDS)('Reused storage (Postgres) with %s', (command) => {
    describe.each([...CASES, ...OTHER_CASES])('$name', ({ follow }) => {
      const db = useDevDatabase();

      it(
        'is followed to the end',
        async () => {
          await follow(postgresJourney(db.connectionString, createTempDir, command));
        },
        timeouts.spinUpPpgDev,
      );
    });
  });

  describe.each(COMMANDS)(
    'Reused storage (Postgres) with %s, a table another table references with ON DELETE CASCADE',
    (command) => {
      const db = useDevDatabase();

      it(
        'names the referencing table in the question, and db update --delete deletes its rows too',
        async () => {
          await reusedReferencedTableJourney(
            postgresJourney(db.connectionString, createTempDir, command),
          );
        },
        timeouts.spinUpPpgDev,
      );
    },
  );

  describe('Reused storage (Postgres) with db update, a column beside a check', () => {
    const db = useDevDatabase();

    it(
      'drops and adds only the column with --delete, and plans no check',
      async () => {
        await reusedColumnBesideCheckJourney(
          postgresJourney(db.connectionString, createTempDir, 'db update'),
        );
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('Reused storage (Postgres) with db update --db and no ref', () => {
    const db = useDevDatabase();

    it(
      'asks nothing on a second run after --rename, though no ref advances',
      async () => {
        await reusedTableWithDbFlagJourney(
          postgresJourney(db.connectionString, createTempDir, 'db update'),
          db.connectionString,
        );
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('Reused storage (Postgres) with db update, a required enum column', () => {
    const db = useDevDatabase();

    it(
      'stops the apply of --delete at its check while rows hold the removed value',
      async () => {
        await requiredReusedStoredValueJourney(
          postgresJourney(db.connectionString, createTempDir, 'db update'),
          TEXT_TYPE,
        );
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe.each(['no default', 'default', 'enum', 'unique'] as const)(
    'Reused storage (Postgres) with db update, a required field with %s',
    (variant) => {
      const db = useDevDatabase();

      it(
        'says what --delete does to the new field, and does it',
        async () => {
          await requiredReusedColumnJourney(
            postgresJourney(db.connectionString, createTempDir, 'db update'),
            variant,
            TEXT_TYPE,
          );
        },
        timeouts.spinUpPpgDev,
      );
    },
  );
});
