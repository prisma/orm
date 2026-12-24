import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { fixturesDir, loadPrisma6Schema, loadPrisma6SchemaText } from './support';

async function warningsOf(caseName: string): Promise<ContractSourceDiagnostic[]> {
  const warnings: ContractSourceDiagnostic[] = [];
  const result = await loadPrisma6Schema(join(fixturesDir, caseName, 'schema.prisma'), (warning) =>
    warnings.push(warning),
  );
  expect(result.ok).toBe(true);
  return warnings;
}

const startingAt = (line: number) =>
  expect.objectContaining({ start: expect.objectContaining({ line, column: 3 }) });

describe('the id lists of a Prisma 6 schema', () => {
  it('are listed in one warning, both sides of a relation together, without one the Prisma 6 client lacks because a side is ignored', async () => {
    expect(await warningsOf('id-lists')).toEqual([
      {
        code: 'PSL.PRISMA6_MONGO_ID_LISTS_NOT_SYNCED',
        severity: 'warning',
        message: [
          'Each side of these many-to-many relations stores a list of ids. The Prisma 6 client updates both lists when it connects or disconnects two documents. Prisma 8 updates only the list you write, and nothing fails when the other one differs: a query from the other side then misses the link, or still finds one you removed. When you move such a write to Prisma 8, write both lists. Relations:',
          '  Post.tags (Tag) with Post.tagIDs and Tag.posts (Post) with Tag.postIDs',
          '  Person.following (Person) with Person.followingIDs and Person.followers (Person) with Person.followerIDs',
        ].join('\n'),
        sourceId: 'id-lists/schema.prisma',
        span: startingAt(9),
      },
    ]);
  });
});

describe('the relations of a Prisma 6 schema whose two fields never match', () => {
  it('are left out on both sides and listed in one warning with the queries that replace them', async () => {
    const warnings = await warningsOf('relation-types-differ');
    expect(warnings.map(({ code }) => code)).toEqual([
      'PSL.PRISMA6_MONGO_RELATIONS_LEFT_OUT',
      'PSL.PRISMA6_MONGO_REFERENTIAL_ACTIONS_NOT_APPLIED',
    ]);
    expect(warnings[0]).toEqual({
      code: 'PSL.PRISMA6_MONGO_RELATIONS_LEFT_OUT',
      severity: 'warning',
      message: [
        'The contract leaves these relations out, on both sides, because each joins two fields stored as different BSON types. MongoDB never matches those, so an include in Prisma 8 would find nothing. The Prisma 6 client goes on loading them, because it converts the key to the type of the id itself. The fields themselves are in the contract. In Prisma 8, replace each include with the query below it. Do not convert the stored values while Prisma 6 still writes them. Relations:',
        '  Session.user (User) and User.sessions (Session): Session.userId is string, User.id is objectId',
        '    Session.user: db.orm.users.where({ id: session.userId }).first()',
        '    User.sessions: db.orm["auth-sessions"].where({ userId: user.id }).all()',
        '  Profile.user (User) and User.profile (Profile): Profile.userId is string, User.id is objectId',
        '    Profile.user: db.orm.users.where({ id: profile.userId }).first()',
        '    User.profile: db.orm.Profile.where({ userId: user.id }).first()',
        '  Part.blob (Blob) and Blob.parts (Part): Part.blobId is binData, Blob.id is objectId',
        "    Part.blob: db.orm.Blob.where({ id: Buffer.from(part.blobId).toString('hex') }).first()",
        "    Blob.parts: db.orm.Part.where({ blobId: Buffer.from(blob.id, 'hex') }).all()",
      ].join('\n'),
      sourceId: 'relation-types-differ/schema.prisma',
      span: startingAt(19),
    });
  });

  it('still have their referential actions listed, which Prisma 6 performs', async () => {
    const [, actions] = await warningsOf('relation-types-differ');
    expect(actions?.message.split('\n').slice(1)).toEqual([
      '  onDelete: Cascade: Session.user (User)',
      '  onDelete: Restrict (the Prisma 6 default): Profile.user (User), Post.author (User), Part.blob (Blob)',
    ]);
  });

  it('are named on one side when the other relation field is ignored', async () => {
    const warnings: ContractSourceDiagnostic[] = [];
    const result = await loadPrisma6SchemaText(
      `datasource db {
  provider = "mongodb"
}

model Level {
  id    String @id @default(auto()) @map("_id") @db.ObjectId
  games Game[] @ignore
}

model Game {
  id      Int     @id @map("_id")
  levelId String?
  level   Level?  @relation(fields: [levelId], references: [id])
}
`,
      (warning) => warnings.push(warning),
    );
    expect(result.ok).toBe(true);
    expect(warnings[0]?.message.split('\n').slice(1)).toEqual([
      '  Game.level (Level): Game.levelId is string, Level.id is objectId',
      '    Game.level: db.orm.Level.where({ id: game.levelId }).first()',
    ]);
  });

  it('are left out with every relation back, also in a schema Prisma 6 refuses as ambiguous', async () => {
    const result = await loadPrisma6SchemaText(`datasource db {
  provider = "mongodb"
}

model Level {
  id    String @id @default(auto()) @map("_id") @db.ObjectId
  games Game[]
  more  Game[]
}

model Game {
  id      Int    @id @map("_id")
  levelId String
  level   Level  @relation(fields: [levelId], references: [id])
}
`);
    if (!result.ok) throw new Error(JSON.stringify(result.failure.diagnostics));
    const models = result.value.domain.namespaces['unbound']?.models;
    expect([models?.['Level']?.relations, models?.['Game']?.relations]).toEqual([{}, {}]);
  });
});
