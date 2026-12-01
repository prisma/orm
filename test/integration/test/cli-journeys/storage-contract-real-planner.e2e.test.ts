/**
 * The project keeps one contract snapshot per storage. A run that answers no question replaces it
 * only when a plan from it to the new contract, made by the real PostgreSQL planner, asks nothing,
 * is not refused and has no operation.
 *
 * Journey S1: `db init` brings one database to a contract, and `db init --db` brings a second
 * database to a contract of the same storage that differs only in the name of a relation field.
 * Both contracts hold a text-backed enum column (stored with a check) and an expression index,
 * whose rebuild from a contract has had faults. The plan from the snapshot changes nothing, so the
 * second run replaces the snapshot and prints no warning.
 */

import { readFileSync } from 'node:fs';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import { runDbInit, timeouts, useDevDatabase } from '../utils/journey-test-helpers';
import { contractSnapshotFile } from '../utils/journey-workspace-helpers';
import { emit, postgresJourney, rows, type StoredNameJourney } from '../utils/stored-name-journeys';

const contract = (postsField: string) => `// use prisma-8

enum Status {
  @@type("pg/text@1")
  OPEN = "open"
  DONE = "done"
}

model User {
  id     Int    @id
  email  String
  status Status
  ${postsField} Post[]
  @@index(expression: sql\`lower(email)\`, name: "users_email_lower")
  @@map("users")
}

model Post {
  id       Int  @id
  authorId Int  @map("author_id")
  author   User @relation(fields: [authorId], references: [id])
  @@map("posts")
}
`;

const KEPT =
  'This run kept the existing contract snapshot, the earlier contract that db update plans from for every database whose structure matches this contract.';

const emittedContract = (journey: StoredNameJourney): unknown =>
  JSON.parse(readFileSync(join(journey.testDir, 'contract.json'), 'utf-8'));

const emittedStorageHash = (journey: StoredNameJourney): string => {
  const emitted: { readonly storage: { readonly storageHash: string } } = JSON.parse(
    readFileSync(join(journey.testDir, 'contract.json'), 'utf-8'),
  );
  return emitted.storage.storageHash;
};

const snapshotContract = (journey: StoredNameJourney, storageHash: string): unknown =>
  JSON.parse(
    readFileSync(contractSnapshotFile(journey.testDir, storageHash, 'contract.json'), 'utf-8'),
  );

withTempDir(({ createTempDir }) => {
  describe('The contract snapshot of a storage, replaced through the real PostgreSQL planner', () => {
    const first = useDevDatabase();
    const second = useDevDatabase();

    it(
      'S1: db init --db at a contract of the same storage that changes no storage replaces the snapshot without a warning',
      async () => {
        const journey = postgresJourney(first.connectionString, createTempDir, 'db update');
        await emit(journey, contract('posts'), 'S1.01');
        const storageHash = emittedStorageHash(journey);
        const initialised = await runDbInit(journey, ['--json']);
        expect(initialised.exitCode, `S1.01: ${initialised.stderr}`).toBe(0);
        expect(snapshotContract(journey, storageHash), 'S1.01: the snapshot is written').toEqual(
          emittedContract(journey),
        );
        const checks = await rows(
          journey,
          `SELECT conname FROM pg_constraint WHERE conrelid = 'users'::regclass AND contype = 'c'`,
        );
        expect(checks, 'S1.01: the enum column has a check').toHaveLength(1);

        await emit(journey, contract('articles'), 'S1.02');
        expect(emittedStorageHash(journey), 'S1.02: the storage is the same').toBe(storageHash);
        const renamed = emittedContract(journey);
        expect(renamed, 'S1.02: the contract differs').not.toEqual(
          snapshotContract(journey, storageHash),
        );

        const again = await runDbInit(journey, ['--db', second.connectionString, '--json']);
        expect(again.exitCode, `S1.03: ${again.stderr}`).toBe(0);
        expect(JSON.stringify(again.events), 'S1.03: no warning').not.toContain(KEPT);
        expect(snapshotContract(journey, storageHash), 'S1.03: the snapshot is replaced').toEqual(
          renamed,
        );
      },
      timeouts.spinUpPpgDev,
    );
  });
});
