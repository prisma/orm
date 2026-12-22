/**
 * A project whose latest migration snapshot records a polymorphic shape this release no longer emits.
 *
 * Earlier releases emitted two single-table variants that give one column different types: the column took the first variant's type, and the second variant's field kept its own codec. This release refuses that schema, so the user fixes it and emits again. The snapshot is history and is read as it is, so `migration plan` plans the fix from it, asking first before it clears the shared column in the second variant's rows.
 *
 * Earlier releases also gave a field an own-table variant restated exactly a column of the variant's table. This release lets the variant inherit the field instead, so the next migration asks before it drops that column.
 */

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import { timeouts, useDevDatabase } from '../utils/journey-test-helpers';
import { emit, planAndApply, postgresJourney, refusal, start } from '../utils/stored-name-journeys';

const SHARED_NOTE = `// use prisma-8

model Task {
  id   Int    @id
  type String

  @@discriminator(type)
  @@map("tasks")
}

model Bug {
  note String?

  @@base(Task, "bug")
}

model Chore {
  note String?

  @@base(Task, "chore")
}
`;

const FIXED = SHARED_NOTE.replace(
  'model Chore {\n  note String?',
  'model Chore {\n  effort Int? @map("chore_effort")',
);

/** Rewrites each snapshot as an earlier release wrote it for `Chore { note Int? }`: the domain field has the codec the schema gave it, and the shared column keeps Bug's type. The storage hash covers only storage, so the snapshot still matches its hash. */
function recordChoreNoteAsInt(testDir: string): void {
  const snapshots = join(testDir, 'migrations', 'snapshots');
  for (const entry of readdirSync(snapshots)) {
    const path = join(snapshots, entry, 'contract.json');
    const contract = JSON.parse(readFileSync(path, 'utf-8'));
    contract.domain.namespaces.public.models.Chore.fields.note.type.codecId = 'pg/int4@1';
    writeFileSync(path, JSON.stringify(contract, null, 2), 'utf-8');
  }
}

withTempDir(({ createTempDir }) => {
  describe('a migration snapshot with a shape this release refuses at emit', () => {
    const db = useDevDatabase();

    it(
      'plans the migration that fixes the schema',
      async () => {
        const journey = postgresJourney(db.connectionString, createTempDir, 'migration plan');
        await start(journey, SHARED_NOTE, '', 'S.01');
        recordChoreNoteAsInt(journey.testDir);

        await emit(journey, FIXED, 'S.02');
        expect(await refusal(journey, [], 'S.03'), 'S.03: the move is asked about').toMatchObject({
          code: 'CLI.CONSENT_REQUIRED',
          meta: { subject: 'Chore.note' },
        });
        expect(
          await planAndApply(journey, ['--delete', 'Chore.note'], 'S.04'),
          'S.04: the new column, and the old one cleared for chores',
        ).toEqual([
          { label: 'Add column "chore_effort" to "tasks"', operationClass: 'additive' },
          {
            label: `Clear "note" in the rows of "tasks" whose "type" is 'chore'`,
            operationClass: 'destructive',
          },
        ]);
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('an own-table variant that restated a base field, which earlier releases gave a column of its own', () => {
    const db = useDevDatabase();
    const RESTATED = `// use prisma-8

model Task {
  id    Int    @id
  title String
  type  String

  @@discriminator(type)
  @@map("tasks")
}

model Feature {
  title String

  @@base(Task, "feature")
  @@map("features")
}
`;
    const EARLIER = RESTATED.replace(
      'model Feature {\n  title String',
      'model Feature {\n  featureTitle String @map("title")',
    );

    /** Rewrites each snapshot as an earlier release wrote it for the restated field: `Feature.title` on column `features.title`. */
    function recordFeatureTitle(testDir: string): void {
      const snapshots = join(testDir, 'migrations', 'snapshots');
      for (const entry of readdirSync(snapshots)) {
        const path = join(snapshots, entry, 'contract.json');
        const contract = JSON.parse(readFileSync(path, 'utf-8'));
        const feature = contract.domain.namespaces.public.models.Feature;
        feature.fields = { title: feature.fields.featureTitle };
        feature.storage.fields = { title: feature.storage.fields.featureTitle };
        writeFileSync(path, JSON.stringify(contract, null, 2), 'utf-8');
      }
    }

    it(
      'asks before it drops the column of the variant table',
      async () => {
        const journey = postgresJourney(db.connectionString, createTempDir, 'migration plan');
        await start(journey, EARLIER, '', 'R.01');
        recordFeatureTitle(journey.testDir);

        await emit(journey, RESTATED, 'R.02');
        expect(await refusal(journey, [], 'R.03'), 'R.03: the drop is asked about').toMatchObject({
          code: 'CLI.CONSENT_REQUIRED',
        });
        expect(
          await planAndApply(journey, ['--delete', 'Feature.title'], 'R.04'),
          'R.04: the column is dropped',
        ).toEqual([
          { label: 'Drop column "title" from "features"', operationClass: 'destructive' },
        ]);
      },
      timeouts.spinUpPpgDev,
    );
  });
});
