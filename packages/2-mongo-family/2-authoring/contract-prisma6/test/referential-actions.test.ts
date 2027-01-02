import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { fixturesDir, loadPrisma6Schema, loadPrisma6SchemaText } from './support';

const intro =
  'MongoDB has no foreign keys, so the Prisma 6 client carries out onDelete and onUpdate itself, also where the schema writes neither. Prisma 8 does not: when you delete a document, or change a value that other documents refer to, nothing refuses it, and the other documents stay as they are. They can then refer to a document that is gone. Where your code does this through Prisma 8, it has to do what Prisma 6 did.';

function actionLines(warnings: readonly ContractSourceDiagnostic[]): string[] {
  return warnings.flatMap(({ message }) => message.split('\n').slice(2));
}

async function warningsOfFixture(caseName: string): Promise<ContractSourceDiagnostic[]> {
  const warnings: ContractSourceDiagnostic[] = [];
  const result = await loadPrisma6Schema(join(fixturesDir, caseName, 'schema.prisma'), (warning) =>
    warnings.push(warning),
  );
  expect(result.ok).toBe(true);
  return warnings;
}

async function loadSchemaWithRelation(userType: string, relation: string, postsAttribute = '') {
  const warnings: ContractSourceDiagnostic[] = [];
  const result = await loadPrisma6SchemaText(
    `datasource db {
  provider = "mongodb"
}

model User {
  id     String @id @default(auto()) @map("_id") @db.ObjectId
  email  String
  region String
  posts  Post[] ${postsAttribute}

  @@unique([email, region])
}

model Post {
  id      String @id @default(auto()) @map("_id") @db.ObjectId
  userId  String @db.ObjectId
  email   String
  region  String?
  altEmail String?
  user    ${userType} @relation(${relation})
}
`,
    (warning) => warnings.push(warning),
  );
  return { result, warnings };
}

describe('referential actions of a Prisma 6 schema', () => {
  it('are listed in one warning by what sets them off, those the schema writes before the Prisma 6 defaults', async () => {
    expect(await warningsOfFixture('referential-actions')).toEqual([
      {
        code: 'PSL.PRISMA6_MONGO_REFERENTIAL_ACTIONS_NOT_APPLIED',
        severity: 'warning',
        message: [
          intro,
          'What Prisma 6 does. Cascade deletes the documents that refer to the deleted one, or writes the changed value into them. SetNull sets their key to null. Restrict and NoAction refuse the delete or the change while there are such documents.',
          '  When a document of User is deleted:',
          '    Cascade: Post.author, Mention.user',
          '    SetNull: Comment.author',
          '    Restrict: Profile.user',
          '    NoAction: Draft.user',
          '    SetNull by default: Reaction.user',
          '    Restrict by default: Like.user, Login.user',
          '  When User.email changes:',
          '    Restrict: Login.user',
          '  When User.handle changes:',
          '    Cascade by default: Mention.user',
          '  When a document of Address is deleted:',
          '    Restrict by default: Shipment.address',
          '  When Address.street or Address.city changes:',
          '    Cascade by default: Shipment.address',
        ].join('\n'),
        sourceId: 'referential-actions/schema.prisma',
        span: expect.objectContaining({ start: expect.objectContaining({ line: 23, column: 3 }) }),
      },
    ]);
  });

  it('include NoAction, for which Prisma 6 refuses the delete on MongoDB', async () => {
    expect(actionLines(await warningsOfFixture('self-relations'))).toEqual([
      '  When a document of Employee is deleted:',
      '    NoAction: Employee.boss',
      '  When a document of Page is deleted:',
      '    Restrict: Page.previous',
    ]);
  });

  it('include an ignored to-one relation field and an ignored model, and no many-to-many relation', async () => {
    expect(actionLines(await warningsOfFixture('ignored-relations'))).toEqual([
      '  When a document of Post is deleted:',
      '    Cascade: Audit.post',
      '    SetNull by default: Note.post',
      '  When a document of Audit is deleted:',
      '    Restrict: AuditLine.audit',
      '  When a document of AuditLine is deleted:',
      '    Cascade: AuditFile.line',
    ]);
  });

  it('give no warning for a schema without relations', async () => {
    expect(await warningsOfFixture('scalars')).toEqual([]);
  });

  it('give no warning for a schema that is refused', async () => {
    const { result, warnings } = await loadSchemaWithRelation(
      'User',
      'fields: [userId], references: [id], onDelete: Cascade, map: "x"',
    );
    expect(result.ok).toBe(false);
    expect(warnings).toEqual([]);
  });

  it.each([
    {
      key: 'altEmail, region',
      onDelete: 'SetNull by default',
      when: 'every field of the key is optional',
    },
    {
      key: 'email, region',
      onDelete: 'Restrict by default',
      when: 'one field of the key is required',
    },
  ])('default to $onDelete when $when', async ({ key, onDelete }) => {
    const { result, warnings } = await loadSchemaWithRelation(
      'User?',
      `fields: [${key}], references: [email, region]`,
    );
    expect(result.ok).toBe(true);
    expect(actionLines(warnings)).toEqual([
      '  When a document of User is deleted:',
      `    ${onDelete}: Post.user`,
      '  When User.email or User.region changes:',
      '    Cascade by default: Post.user',
    ]);
  });

  it.each(['Cascade', 'SetNull', 'Restrict', 'NoAction'])(
    'list a written onUpdate: %s on a field that can change',
    async (action) => {
      const { result, warnings } = await loadSchemaWithRelation(
        'User?',
        `fields: [altEmail, region], references: [email, region], onUpdate: ${action}`,
      );
      expect(result.ok).toBe(true);
      expect(actionLines(warnings)).toEqual([
        '  When a document of User is deleted:',
        '    SetNull by default: Post.user',
        '  When User.email or User.region changes:',
        `    ${action}: Post.user`,
      ]);
    },
  );

  it('name only the fields that can change, and list a model with a written action first', async () => {
    const warnings: ContractSourceDiagnostic[] = [];
    const result = await loadPrisma6SchemaText(
      `datasource db {
  provider = "mongodb"
}

model Tag {
  id    String @id @default(auto()) @map("_id") @db.ObjectId
  name  String
  marks Mark[]

  @@unique([id, name])
}

model User {
  id    String @id @default(auto()) @map("_id") @db.ObjectId
  marks Mark[]
}

model Mark {
  id      String @id @default(auto()) @map("_id") @db.ObjectId
  tagId   String @db.ObjectId
  tagName String
  tag     Tag    @relation(fields: [tagId, tagName], references: [id, name])
  userId  String @db.ObjectId
  user    User   @relation(fields: [userId], references: [id], onDelete: Cascade)
}
`,
      (warning) => warnings.push(warning),
    );
    expect(result.ok).toBe(true);
    expect(actionLines(warnings)).toEqual([
      '  When a document of User is deleted:',
      '    Cascade: Mark.user',
      '  When a document of Tag is deleted:',
      '    Restrict by default: Mark.tag',
      '  When Tag.name changes:',
      '    Cascade by default: Mark.tag',
    ]);
  });

  it.each(['onDelete', 'onUpdate'])('refuse %s on the side without the key', async (event) => {
    const { result, warnings } = await loadSchemaWithRelation(
      'User',
      'fields: [userId], references: [id]',
      `@relation(${event}: Cascade)`,
    );
    expect(result.ok ? [] : result.failure.diagnostics).toEqual([
      expect.objectContaining({
        code: 'PSL_INVALID_ATTRIBUTE_ARGUMENT',
        message:
          'Relation field "User.posts": @relation onDelete and onUpdate belong on the relation field that has "fields" and "references". Prisma 6 refuses them here too. Move them to that field of "Post".',
      }),
    ]);
    expect(warnings).toEqual([]);
  });

  it.each(['SetDefault', 'cascade', '"Cascade"'])(
    'refuse onDelete: %s, which Prisma 6 does not accept on MongoDB',
    async (action) => {
      const { result } = await loadSchemaWithRelation(
        'User',
        `fields: [userId], references: [id], onDelete: ${action}`,
      );
      expect(result.ok ? [] : result.failure.diagnostics).toEqual([
        expect.objectContaining({
          code: 'PSL_INVALID_ATTRIBUTE_ARGUMENT',
          message:
            'Relation field "Post.user": @relation onDelete must be Cascade, Restrict, NoAction or SetNull, the actions Prisma 6 accepts on MongoDB.',
        }),
      ]);
    },
  );
});
