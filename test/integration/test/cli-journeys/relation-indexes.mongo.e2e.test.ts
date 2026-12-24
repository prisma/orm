/**
 * Journey (MongoDB): a contract without relation indexes, as releases before them wrote it, moves to one with them on a database that holds documents.
 */

import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { runMigrate, runMigrationPlan } from '../utils/journey-test-helpers';
import {
  documents,
  expectSettled,
  useMongoJourneys,
  useSchema,
} from '../utils/mongo-stored-name-journeys';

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

  it('R1: the plan creates the index beside the documents, and writing or removing the same @@index afterwards changes nothing', async () => {
    const journey = project('r1_upgrade');
    const { ctx, db } = journey;
    const indexNames = async () =>
      (await db.collection('posts').listIndexes().toArray()).map(({ name }) => name).sort();
    await useSchema(journey, postsPsl(', index: false'), 'R1.01');
    const before = await runMigrationPlan(ctx, ['--name', 'init', '--json']);
    expect(before.exitCode, `R1.02: ${before.stderr}`).toBe(0);
    const created = await runMigrate(ctx, ['--json']);
    expect(created.exitCode, `R1.03: ${created.stderr}`).toBe(0);
    const { insertedId } = await db.collection('users').insertOne({ name: 'Ada' });
    await db.collection('posts').insertMany([
      { title: 'first', authorId: insertedId },
      { title: 'second', authorId: insertedId },
    ]);
    const without = await indexNames();

    await useSchema(journey, postsPsl(''), 'R1.04');
    const planned = await runMigrationPlan(ctx, ['--name', 'relation_indexes', '--json']);
    expect(planned.exitCode, `R1.05: ${planned.stderr}`).toBe(0);
    const migrated = await runMigrate(ctx, ['--json']);
    expect(migrated.exitCode, `R1.06: ${migrated.stdout}${migrated.stderr}`).toBe(0);

    expect({
      without,
      with: await indexNames(),
      titles: (await documents(db, 'posts')).map(({ title }) => title).sort(),
    }).toEqual({
      without: ['_id_'],
      with: ['_id_', 'authorId_1'],
      titles: ['first', 'second'],
    });
    await expectSettled(journey, 'R1.07');

    await useSchema(journey, postsPsl('', '@@index([authorId])'), 'R1.08');
    await expectSettled(journey, 'R1.09');
  });
});
