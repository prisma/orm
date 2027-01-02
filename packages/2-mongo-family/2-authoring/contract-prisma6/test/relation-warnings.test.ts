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
          'Each side of these many-to-many relations stores a list of ids. The Prisma 6 client updates both lists when it connects or disconnects two documents. Prisma 8 updates only the list you write, and nothing fails when the other one differs: a query from the other side then misses the link, or still finds one you removed. When you move such a write to Prisma 8, write both lists, with `addToSet` to link and `pull` to unlink. Relations:',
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
      'PSL.PRISMA6_MONGO_RELATION_TYPES_NEVER_EQUAL',
      'PSL.PRISMA6_MONGO_REFERENTIAL_ACTIONS_NOT_APPLIED',
    ]);
    expect(warnings[0]).toEqual({
      code: 'PSL.PRISMA6_MONGO_RELATION_TYPES_NEVER_EQUAL',
      severity: 'warning',
      message: [
        'The contract leaves these relations out, on both sides, because each joins two fields stored as different BSON types. MongoDB never matches those, so an include in Prisma 8 would find nothing. The Prisma 6 client still loads them, because it converts the key before it compares. The fields themselves are in the contract. In Prisma 8, use the queries below instead of an include. They load the related documents of one document; for a list of documents, collect the keys and load all related documents with one `in` query. Do not convert the stored values while Prisma 6 still writes them. Relations:',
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
    expect(actions?.message.split('\n').slice(2)).toEqual([
      '  When a document of User is deleted:',
      '    Cascade: Session.user',
      '    Restrict by default: Profile.user, Post.author',
      '  When a document of Blob is deleted:',
      '    Restrict by default: Part.blob',
    ]);
  });

  it('give no warning when the other side is ignored, because the Prisma 6 client then lacks both', async () => {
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
    if (!result.ok) throw new Error(JSON.stringify(result.failure.diagnostics));
    expect(result.value.domain.namespaces['unbound']?.models['Game']?.relations).toEqual({});
    expect(warnings.map(({ code }) => code)).toEqual([
      'PSL.PRISMA6_MONGO_REFERENTIAL_ACTIONS_NOT_APPLIED',
    ]);
  });

  async function leftOutLines(models: string): Promise<string[] | undefined> {
    const warnings: ContractSourceDiagnostic[] = [];
    const result = await loadPrisma6SchemaText(
      `datasource db {\n  provider = "mongodb"\n}\n${models}`,
      (warning) => warnings.push(warning),
    );
    if (!result.ok) throw new Error(JSON.stringify(result.failure.diagnostics));
    const relations = Object.values(result.value.domain.namespaces['unbound']?.models ?? {}).map(
      (model) => model.relations,
    );
    expect(relations.every((of) => Object.keys(of).length === 0)).toBe(true);
    return warnings[0]?.message.split('\n').slice(1);
  }

  it('are left out with every relation back, also in a schema Prisma 6 refuses as ambiguous', async () => {
    expect(
      await leftOutLines(`
model Level {
  id    String @id @default(auto()) @map("_id") @db.ObjectId
  games Game[]
  more  Game[]
}

model Game {
  id      Int    @id @map("_id")
  levelId String?
  level   Level? @relation(fields: [levelId], references: [id])
}
`),
    ).toEqual([
      '  Game.level (Level) and Level.games (Game) and Level.more (Game): Game.levelId is string, Level.id is objectId',
      '    Game.level: db.orm.Level.where({ id: game.levelId }).first(), after a check that game.levelId is not null',
      '    Level.games: db.orm.Game.where({ levelId: level.id }).all()',
      '    Level.more: db.orm.Game.where({ levelId: level.id }).all()',
    ]);
  });

  it('are paired by name when two relations share a key', async () => {
    expect(
      await leftOutLines(`
model User {
  id      String @id @default(auto()) @map("_id") @db.ObjectId
  written Post[] @relation("author")
  owned   Post[] @relation("owner")
}

model Post {
  id     Int    @id @map("_id")
  userId String
  author User   @relation("author", fields: [userId], references: [id])
  owner  User   @relation("owner", fields: [userId], references: [id])
}
`),
    ).toEqual([
      '  Post.author (User) and User.written (Post): Post.userId is string, User.id is objectId',
      '    Post.author: db.orm.User.where({ id: post.userId }).first()',
      '    User.written: db.orm.Post.where({ userId: user.id }).all()',
      '  Post.owner (User) and User.owned (Post): Post.userId is string, User.id is objectId',
      '    Post.owner: db.orm.User.where({ id: post.userId }).first()',
      '    User.owned: db.orm.Post.where({ userId: user.id }).all()',
    ]);
  });

  it('get queries that convert an ObjectId key to bytes, and variables that are valid JavaScript', async () => {
    expect(
      await leftOutLines(`
model Class {
  id    Bytes  @id @map("_id")
  seats Seat[]
}

model Seat {
  id      Int   @id @map("_id")
  classId Bytes @db.ObjectId
  class   Class @relation(fields: [classId], references: [id])
}
`),
    ).toEqual([
      '  Seat.class (Class) and Class.seats (Seat): Seat.classId is objectId, Class.id is binData',
      "    Seat.class: db.orm.Class.where({ id: Buffer.from(seat.classId, 'hex') }).first()",
      "    Class.seats: db.orm.Seat.where({ classId: Buffer.from(classDocument.id).toString('hex') }).all()",
    ]);
  });

  it('get queries that keep `db` for the client and check an optional field on either side', async () => {
    expect(
      await leftOutLines(`
model Db {
  id     String  @id @default(auto()) @map("_id") @db.ObjectId
  code   String? @unique @db.ObjectId
  tables Table[]
}

model Table {
  id     Int     @id @map("_id")
  dbCode String?
  db     Db?     @relation(fields: [dbCode], references: [code])
}
`),
    ).toEqual([
      '  Table.db (Db) and Db.tables (Table): Table.dbCode is string, Db.code is objectId',
      '    Table.db: db.orm.Db.where({ code: table.dbCode }).first(), after a check that table.dbCode is not null',
      '    Db.tables: db.orm.Table.where({ dbCode: dbDocument.code }).all(), after a check that dbDocument.code is not null',
    ]);
  });

  it('are listed without a relation back when the other model has none, which Prisma 6 refuses', async () => {
    expect(
      await leftOutLines(`
model Level {
  id String @id @default(auto()) @map("_id") @db.ObjectId
}

model Game {
  id      Int    @id @map("_id")
  levelId String
  level   Level  @relation(fields: [levelId], references: [id])
}
`),
    ).toEqual([
      '  Game.level (Level): Game.levelId is string, Level.id is objectId',
      '    Game.level: db.orm.Level.where({ id: game.levelId }).first()',
    ]);
  });
});
