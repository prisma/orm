import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { fixturesDir, loadPrisma6Schema, loadPrisma6SchemaText } from './support';

const intro =
  'MongoDB has no foreign keys, so the Prisma 6 client carries out onDelete and onUpdate itself. Prisma 8 does not. A delete or key change that Prisma 6 would refuse (Restrict, and on MongoDB also NoAction) succeeds, and Cascade and SetNull change no related documents, so documents can be left pointing at a document that is gone. Before you delete a document or change its key through Prisma 8, check or change the related documents in your own code. That still misses a document another client adds at the same time. Relations:';

function relationsListed(warnings: readonly ContractSourceDiagnostic[]): string[] {
  return warnings.flatMap(({ message }) => message.split('\n').slice(1));
}

async function warningsOfFixture(caseName: string): Promise<ContractSourceDiagnostic[]> {
  const warnings: ContractSourceDiagnostic[] = [];
  const result = await loadPrisma6Schema(join(fixturesDir, caseName, 'schema.prisma'), (warning) =>
    warnings.push(warning),
  );
  expect(result.ok).toBe(true);
  return warnings;
}

async function readRelation(userField: string, relation: string, postsAttribute = '') {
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
  user    ${userField} @relation(${relation})
}
`,
    (warning) => warnings.push(warning),
  );
  return { result, warnings };
}

describe('referential actions of a Prisma 6 schema', () => {
  it('are listed in one warning, those the schema writes before the Prisma 6 defaults', async () => {
    expect(await warningsOfFixture('referential-actions')).toEqual([
      {
        code: 'PSL.PRISMA6_MONGO_REFERENTIAL_ACTIONS_NOT_APPLIED',
        severity: 'warning',
        message: [
          intro,
          '  onDelete: Cascade: Post.author (User), Mention.user (User)',
          '  onDelete: SetNull: Comment.author (User)',
          '  onDelete: Restrict: Profile.user (User)',
          '  onDelete: NoAction: Draft.user (User)',
          '  onUpdate: Restrict: Login.user (User.email)',
          '  onDelete: SetNull (the Prisma 6 default): Reaction.user (User)',
          '  onDelete: Restrict (the Prisma 6 default): Like.user (User), Login.user (User), Shipment.address (Address)',
          '  onUpdate: Cascade (the Prisma 6 default): Mention.user (User.handle), Shipment.address (Address.street, Address.city)',
        ].join('\n'),
        sourceId: 'referential-actions/schema.prisma',
        span: expect.objectContaining({ start: expect.objectContaining({ line: 23, column: 3 }) }),
      },
    ]);
  });

  it('include NoAction, for which Prisma 6 refuses the delete on MongoDB', async () => {
    expect(relationsListed(await warningsOfFixture('self-relations'))).toEqual([
      '  onDelete: Restrict: Page.previous (Page)',
      '  onDelete: NoAction: Employee.boss (Employee)',
    ]);
  });

  it('include an ignored to-one relation field and an ignored model, and no many-to-many relation', async () => {
    expect(relationsListed(await warningsOfFixture('ignored-relations'))).toEqual([
      '  onDelete: Cascade: Audit.post (Post), AuditFile.line (AuditLine)',
      '  onDelete: Restrict: AuditLine.audit (Audit)',
      '  onDelete: SetNull (the Prisma 6 default): Note.post (Post)',
    ]);
  });

  it('give no warning for a schema without relations', async () => {
    expect(await warningsOfFixture('scalars')).toEqual([]);
  });

  it('give no warning for a schema that is refused', async () => {
    const { result, warnings } = await readRelation(
      'User',
      'fields: [userId], references: [id], onDelete: Cascade, map: "x"',
    );
    expect(result.ok).toBe(false);
    expect(warnings).toEqual([]);
  });

  it.each([
    { key: 'altEmail, region', onDelete: 'SetNull', when: 'every field of the key is optional' },
    { key: 'email, region', onDelete: 'Restrict', when: 'one field of the key is required' },
  ])('default to onDelete: $onDelete when $when', async ({ key, onDelete }) => {
    const { result, warnings } = await readRelation(
      'User?',
      `fields: [${key}], references: [email, region]`,
    );
    expect(result.ok).toBe(true);
    expect(relationsListed(warnings)).toEqual([
      `  onDelete: ${onDelete} (the Prisma 6 default): Post.user (User)`,
      '  onUpdate: Cascade (the Prisma 6 default): Post.user (User.email, User.region)',
    ]);
  });

  it.each(['onDelete', 'onUpdate'])('refuse %s on the side without the key', async (event) => {
    const { result, warnings } = await readRelation(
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
      const { result } = await readRelation(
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
