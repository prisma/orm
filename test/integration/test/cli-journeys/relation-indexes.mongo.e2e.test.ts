/**
 * Journey (MongoDB): a project whose contract was emitted before relations got indexes is upgraded, on a database that already holds documents. Also databases in which somebody built such an index by hand.
 */

import { cpSync } from 'node:fs';
import { timeouts } from '@repo/test-utils';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { runContractEmit, runMigrate, runMigrationPlan } from '../utils/journey-test-helpers';
import {
  documents,
  expectSettled,
  operationLabels,
  planAndMigrate,
  useMongoJourneys,
  useSchema,
} from '../utils/mongo-stored-name-journeys';

const writtenBy801 = join(
  import.meta.dirname,
  '../upgrade-instructions/mongo-relation-indexes/fixtures/written-by-8.0.1',
);

function postsPsl(relationArguments: string, index = ''): string {
  return `// use prisma-8

model User {
  id    ObjectId @id @map("_id")
  name  String
  posts Post[]

  @@map("users")
}

model Post {
  id       ObjectId @id @map("_id")
  title    String
  authorId ObjectId
  author   User     @relation(fields: [authorId], references: [id]${relationArguments})
  ${index}
  @@map("posts")
}
`;
}

describe('Journey (MongoDB): relations get their indexes', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  const project = useMongoJourneys('mongo-relation-indexes');

  it('R1: a project that release 8.0.1 wrote gets the index beside its documents, and writing or removing the same @@index afterwards changes nothing', async () => {
    const journey = project('r1_upgrade');
    const { ctx, db } = journey;
    const indexNames = async () =>
      (await db.collection('posts').listIndexes().toArray()).map(({ name }) => name).sort();
    cpSync(writtenBy801, ctx.testDir, { recursive: true });
    const created = await runMigrate(ctx, ['--json']);
    expect(created.exitCode, `R1.01: ${created.stdout}${created.stderr}`).toBe(0);
    const { insertedId } = await db.collection('users').insertOne({ name: 'Ada' });
    await db.collection('posts').insertMany([
      { title: 'first', authorId: insertedId },
      { title: 'second', authorId: insertedId },
    ]);
    const without = await indexNames();

    const emitted = await runContractEmit(ctx);
    expect(emitted.exitCode, `R1.02: ${emitted.stderr}`).toBe(0);
    const planned = await runMigrationPlan(ctx, ['--name', 'relation_indexes', '--json']);
    expect(planned.exitCode, `R1.03: ${planned.stderr}`).toBe(0);
    const migrated = await runMigrate(ctx, ['--json']);
    expect(migrated.exitCode, `R1.04: ${migrated.stdout}${migrated.stderr}`).toBe(0);

    expect({
      planned: operationLabels(planned),
      without,
      with: await indexNames(),
      titles: (await documents(db, 'posts')).map(({ title }) => title).sort(),
    }).toEqual({
      planned: ['Create index authorId_1 on posts (authorId:1)'],
      without: ['_id_'],
      with: ['_id_', 'authorId_1'],
      titles: ['first', 'second'],
    });
    await expectSettled(journey, 'R1.05');

    await useSchema(journey, postsPsl('', '@@index([authorId])'), 'R1.06');
    await expectSettled(journey, 'R1.07');
  });

  it('R2: an index the database already has under the default name is kept, and one under another name is kept once the schema writes it', async () => {
    const journey = project('r2_built_by_hand');
    const { ctx, db } = journey;
    const posts = db.collection('posts');
    const indexNames = async () =>
      (await posts.listIndexes().toArray()).map(({ name }) => name).sort();
    await useSchema(journey, postsPsl(', index: false'), 'R2.01');
    await planAndMigrate(journey, [], 'R2.02 init');

    await posts.createIndex({ authorId: 1 }, { name: 'posts_author' });
    await useSchema(journey, postsPsl(''), 'R2.03');
    const planned = await runMigrationPlan(ctx, ['--name', 'refused', '--json']);
    expect(planned.exitCode, `R2.04: ${planned.stderr}`).toBe(0);
    const refusedRun = await runMigrate(ctx, ['--json']);
    expect(refusedRun.exitCode, 'R2.05').not.toBe(0);
    expect(`${refusedRun.stdout}${refusedRun.stderr}`).toContain('same keys and options');
    expect(await indexNames()).toEqual(['_id_', 'posts_author']);

    await posts.dropIndex('posts_author');
    await posts.createIndex({ authorId: 1 });
    const applied = await runMigrate(ctx, ['--json']);
    expect(applied.exitCode, `R2.06: ${applied.stdout}${applied.stderr}`).toBe(0);
    expect(await indexNames()).toEqual(['_id_', 'authorId_1']);
    await expectSettled(journey, 'R2.07');
  });

  it('R3: an index the database has is kept when the schema writes it with its name', async () => {
    const journey = project('r3_named');
    const { db } = journey;
    await useSchema(journey, postsPsl(', index: false'), 'R3.01');
    await planAndMigrate(journey, [], 'R3.02 init');
    await db.collection('posts').createIndex({ authorId: 1 }, { name: 'posts_author' });

    await useSchema(journey, postsPsl('', '@@index([authorId], map: "posts_author")'), 'R3.03');
    await expectSettled(journey, 'R3.04');
    const labels = await planAndMigrate(journey, [], 'R3.05 named');
    const names = (await db.collection('posts').listIndexes().toArray()).map(({ name }) => name);

    expect({ labels, names: names.sort() }).toEqual({
      labels: ['Create index posts_author on posts (authorId:1)'],
      names: ['_id_', 'posts_author'],
    });
  });
});
