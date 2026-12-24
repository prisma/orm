import { crossRef } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { fixtureInterpreterTypes } from './fixture-codec-descriptors';
import {
  createBuiltinLikeControlMutationDefaults,
  interpretSqlContract,
  modelsOf,
  postgresScalarTypeDescriptors,
  postgresTarget,
} from './fixtures';
import { sqlStorageFromSuccessfulSqlInterpretation } from './interpret-sql-contract-storage';
import { unboundTables } from './unbound-tables';

const baseInput = {
  ...fixtureInterpreterTypes,
  target: postgresTarget,
  scalarColumnDescriptors: postgresScalarTypeDescriptors,
  composedExtensionContracts: new Map(),
  createNamespace: createTestSqlNamespace,
  requiredCapabilities: ['db.scalarList'],
} as const;

const builtinControlMutationDefaults = createBuiltinLikeControlMutationDefaults();

describe('interpretPslDocumentToSqlContract relations', () => {
  const cascade = '@relation(fields: [pid], references: [id], onDelete: Cascade)';
  const restrict = '@relation(fields: [pid], references: [id], onDelete: Restrict)';

  it.each([
    [cascade, restrict],
    [restrict, cascade],
    ['@relation', cascade],
    [cascade, '@relation'],
    [cascade, `${cascade} ${cascade}`],
  ])('rejects a second @relation in %s %s', (first, rest) => {
    const prefix = `  parent Parent ${first} `;
    const result = interpretSqlContract(
      `model Parent {
  id Int @id
  children Child[]
}
model Child {
  id Int @id
  pid Int
${prefix}${rest}
}`,
      baseInput,
    );

    expect(result.ok ? [] : result.failure.diagnostics).toMatchObject([
      {
        code: 'PSL_DUPLICATE_ATTRIBUTE',
        message: '`@relation` declared more than once on field "Child.parent".',
        span: { start: { line: 8, column: prefix.length + 1 } },
      },
    ]);
  });

  it('rejects a second @relation on a scalar field', () => {
    const result = interpretSqlContract(
      `model Child {
  id Int @id
  pid Int @relation @relation
}`,
      baseInput,
    );
    expect(result.ok ? [] : result.failure.diagnostics).toMatchObject([
      { code: 'PSL_DUPLICATE_ATTRIBUTE', span: { start: { line: 3, column: 21 } } },
    ]);
  });

  it('rejects identical @relation attributes on a backrelation', () => {
    const result = interpretSqlContract(
      `model Parent {
  id Int @id
  children Child[] @relation("Family") @relation("Family")
}
model Child {
  id Int @id
  pid Int
  parent Parent @relation("Family", fields: [pid], references: [id])
}`,
      baseInput,
    );

    expect(result.ok ? [] : result.failure.diagnostics).toMatchObject([
      {
        code: 'PSL_DUPLICATE_ATTRIBUTE',
        message: '`@relation` declared more than once on field "Parent.children".',
      },
    ]);
  });

  it('accepts relation navigation list fields and emits relation metadata for both sides', () => {
    const result = interpretSqlContract(
      `model User {
  id Int @id
  posts Post[]
}

model Post {
  id Int @id
  userId Int
  user User @relation(fields: [userId], references: [id])
}
`,
      { ...baseInput },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.roots).toEqual({
      User: crossRef('User', 'public'),
      Post: crossRef('Post', 'public'),
    });

    const models = modelsOf(result.value) as Record<
      string,
      { relations?: Record<string, unknown> }
    >;
    expect(models['User']?.relations).toMatchObject({
      posts: {
        to: crossRef('Post', 'public'),
        cardinality: '1:N',
        on: {
          localFields: ['id'],
          targetFields: ['userId'],
        },
      },
    });
    expect(models['Post']?.relations).toMatchObject({
      user: {
        to: crossRef('User', 'public'),
        cardinality: 'N:1',
        nullable: false,
        on: {
          localFields: ['userId'],
          targetFields: ['id'],
        },
      },
    });
  });

  it('records nullable: true on an optional relation field backed by an optional FK field', () => {
    const result = interpretSqlContract(
      `model User {
  id Int @id
  posts Post[]
}

model Post {
  id Int @id
  userId Int?
  user User? @relation(fields: [userId], references: [id])
}
`,
      { ...baseInput },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const models = modelsOf(result.value) as Record<
      string,
      { relations?: Record<string, unknown> }
    >;
    expect(models['Post']?.relations).toMatchObject({
      user: { cardinality: 'N:1', nullable: true },
    });
    expect(models['User']?.relations).toMatchObject({
      posts: expect.not.objectContaining({ nullable: expect.anything() }),
    });
  });

  it('records the 1:1 back side as nullable from its own optionality', () => {
    const result = interpretSqlContract(
      `model User {
  id Int @id
  profile Profile?
}

model Profile {
  id Int @id
  userId Int @unique
  user User @relation(fields: [userId], references: [id])
}
`,
      { ...baseInput },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const models = modelsOf(result.value) as Record<
      string,
      { relations?: Record<string, unknown> }
    >;
    expect(models['User']?.relations).toMatchObject({
      profile: { cardinality: '1:1', nullable: true },
    });
    expect(models['Profile']?.relations).toMatchObject({
      user: { cardinality: 'N:1', nullable: false },
    });
  });

  it('rejects a required relation field whose FK fields include an optional field', () => {
    const result = interpretSqlContract(
      `model User {
  id Int @id
  posts Post[]
}

model Post {
  id Int @id
  userId Int?
  user User @relation(fields: [userId], references: [id])
}
`,
      { ...baseInput },
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual([
      expect.objectContaining({
        code: 'PSL_RELATION_NULLABILITY_MISMATCH',
        message: expect.stringContaining('Relation field "Post.user" is required'),
      }),
    ]);
  });

  it('rejects an optional relation field whose FK fields are all required', () => {
    const result = interpretSqlContract(
      `model User {
  id Int @id
  posts Post[]
}

model Post {
  id Int @id
  userId Int
  user User? @relation(fields: [userId], references: [id])
}
`,
      { ...baseInput },
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual([
      expect.objectContaining({
        code: 'PSL_RELATION_NULLABILITY_MISMATCH',
        message: expect.stringContaining('Relation field "Post.user" is optional'),
      }),
    ]);
  });

  it('accepts a bare model-typed optional field with no @relation as the 1:1 back side', () => {
    const result = interpretSqlContract(
      `model User {
  id Int @id
  profile Profile?
}

model Profile {
  id Int @id
  userId Int @unique
  user User @relation(fields: [userId], references: [id])
}
`,
      { ...baseInput },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const models = modelsOf(result.value) as Record<
      string,
      { relations?: Record<string, unknown> }
    >;
    expect(models['User']?.relations).toMatchObject({
      profile: {
        to: crossRef('Profile', 'public'),
        cardinality: '1:1',
        nullable: true,
        on: {
          localFields: ['id'],
          targetFields: ['userId'],
        },
      },
    });
    expect(models['Profile']?.relations).toMatchObject({
      user: {
        to: crossRef('User', 'public'),
        cardinality: 'N:1',
        on: {
          localFields: ['userId'],
          targetFields: ['id'],
        },
      },
    });
  });

  it('reports an unnamed backrelation as orphaned when only a differently named FK side was rejected', () => {
    const result = interpretSqlContract(
      `model A {
  id Int @id
  bId Int?
  b B @relation("named", fields: [bId], references: [id])
}

model B {
  id Int @id
  as A[]
}
`,
      { ...baseInput },
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics.map((diagnostic) => diagnostic.code).sort()).toEqual([
      'PSL_ORPHANED_BACKRELATION',
      'PSL_RELATION_NULLABILITY_MISMATCH',
    ]);
  });

  it('reports an orphaned 1:1 backrelation candidate when no FK points back at it', () => {
    const result = interpretSqlContract(
      `model User {
  id Int @id
  profile Profile?
}

model Profile {
  id Int @id
}
`,
      { ...baseInput },
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'PSL_ORPHANED_BACKRELATION',
          message: expect.stringContaining('User.profile'),
        }),
      ]),
    );
  });

  it('reports an unresolved key type, not the relation that joins on the key', () => {
    const result = interpretSqlContract(
      `model User {
  id    Foo @id
  posts Post[]
}

model Post {
  id       Int  @id
  authorId Int
  author   User @relation(fields: [authorId], references: [id])
}
`,
      { ...baseInput },
    );

    expect(
      result.ok ? [] : result.failure.diagnostics.map(({ code, message }) => ({ code, message })),
    ).toEqual([{ code: 'PSL_UNRESOLVED_REFERENCE', message: 'Cannot find type "Foo"' }]);
  });

  it('still reports the relation error the build finds when every field type resolves', () => {
    const result = interpretSqlContract(
      `model User {
  id    Int @id
  posts Post[]
}

model Post {
  id       Int  @id
  authorId Int
  author   User @relation(fields: [authorId], references: [id], index: "post_author_gone")
}
`,
      { ...baseInput },
    );

    expect(result.ok ? [] : result.failure.diagnostics.map(({ code }) => code)).toEqual([
      'PSL_INVALID_RELATION_ATTRIBUTE',
    ]);
  });

  it('reports an unknown composite type member type, not the error the build would find', () => {
    const result = interpretSqlContract(
      `type Address {
  street Foo
}

model User {
  id    Int @id
  posts Post[]
}

model Post {
  id       Int  @id
  authorId Int
  author   User @relation(fields: [authorId], references: [id], index: "post_author_gone")
}
`,
      { ...baseInput },
    );

    expect(
      result.ok ? [] : result.failure.diagnostics.map(({ code, message }) => ({ code, message })),
    ).toEqual([{ code: 'PSL_UNRESOLVED_REFERENCE', message: 'Cannot find type "Foo"' }]);
  });

  it.each([
    [
      'an over-qualified type',
      'a.b.Int',
      ['PSL_INVALID_QUALIFIED_NAME', 'PSL_INVALID_QUALIFIED_TYPE'],
    ],
    ['no type', '', ['PSL_INVALID_MODEL_MEMBER']],
  ])('reports a key with %s, not the relation that joins on the key', (_, type, codes) => {
    const result = interpretSqlContract(
      `model User {
  id    ${type} @id
  posts Post[]
}

model Post {
  id       Int  @id
  authorId Int
  author   User @relation(fields: [authorId], references: [id])
}
`,
      { ...baseInput },
    );

    expect(result.ok ? [] : result.failure.diagnostics.map(({ code }) => code)).toEqual(codes);
  });

  it('still rejects a field whose type is neither a model, enum, composite, nor scalar', () => {
    const result = interpretSqlContract(
      `model User {
  id Int @id
  nonsense Nonsense
}
`,
      { ...baseInput },
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toHaveLength(1);
    expect(result.failure.diagnostics.map(({ code, message }) => ({ code, message }))).toEqual([
      { code: 'PSL_UNRESOLVED_REFERENCE', message: 'Cannot find type "Nonsense"' },
    ]);
  });

  it('matches named backrelations using positional and named relation forms', () => {
    const result = interpretSqlContract(
      `model User {
  id Int @id
  authored Post[] @relation("AuthoredPosts")
  reviewed Post[] @relation(name: "ReviewedPosts")
}

model Post {
  id Int @id
  authorId Int
  reviewerId Int
  author User @relation("AuthoredPosts", fields: [authorId], references: [id])
  reviewer User @relation(name: "ReviewedPosts", fields: [reviewerId], references: [id])
}
`,
      { ...baseInput },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const models = modelsOf(result.value) as Record<
      string,
      { relations?: Record<string, unknown> }
    >;
    expect(models['User']?.relations).toMatchObject({
      authored: {
        to: crossRef('Post', 'public'),
        cardinality: '1:N',
        on: {
          localFields: ['id'],
          targetFields: ['authorId'],
        },
      },
      reviewed: {
        to: crossRef('Post', 'public'),
        cardinality: '1:N',
        on: {
          localFields: ['id'],
          targetFields: ['reviewerId'],
        },
      },
    });
  });

  it('matches backrelations with unrelated FK metadata present', () => {
    const result = interpretSqlContract(
      `model User {
  id Int @id
  posts Post[]
}

model Post {
  id Int @id
  userId Int
  user User @relation(fields: [userId], references: [id])
}

model Team {
  id Int @id
}

model Member {
  id Int @id
  teamId Int
  team Team @relation(fields: [teamId], references: [id])
}
`,
      { ...baseInput },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.roots).toEqual({
      User: crossRef('User', 'public'),
      Post: crossRef('Post', 'public'),
      Team: crossRef('Team', 'public'),
      Member: crossRef('Member', 'public'),
    });

    const models = modelsOf(result.value) as Record<
      string,
      { relations?: Record<string, unknown> }
    >;
    expect(models['User']?.relations).toMatchObject({
      posts: { to: crossRef('Post', 'public'), cardinality: '1:N' },
    });
    expect(models['Post']?.relations).toMatchObject({
      user: { to: crossRef('User', 'public'), cardinality: 'N:1' },
    });
    expect(models['Member']?.relations).toMatchObject({
      team: { to: crossRef('Team', 'public'), cardinality: 'N:1' },
    });
  });

  it('matches self-referential backrelations when disambiguated by relation name', () => {
    const result = interpretSqlContract(
      `model Employee {
  id Int @id
  managerId Int?
  manager Employee? @relation("Manages", fields: [managerId], references: [id])
  reports Employee[] @relation("Manages")
}
`,
      { ...baseInput },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const models = modelsOf(result.value) as Record<
      string,
      { relations?: Record<string, unknown> }
    >;
    expect(models['Employee']?.relations).toMatchObject({
      manager: {
        to: crossRef('Employee', 'public'),
        cardinality: 'N:1',
        on: {
          localFields: ['managerId'],
          targetFields: ['id'],
        },
      },
      reports: {
        to: crossRef('Employee', 'public'),
        cardinality: '1:N',
        on: {
          localFields: ['id'],
          targetFields: ['managerId'],
        },
      },
    });
  });

  it('returns diagnostics for ambiguous self-referential backrelations without a relation name', () => {
    const result = interpretSqlContract(
      `model Employee {
  id Int @id
  managerId Int?
  mentorId Int?
  manager Employee? @relation(fields: [managerId], references: [id])
  mentor Employee? @relation(fields: [mentorId], references: [id])
  reports Employee[]
}
`,
      { ...baseInput },
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(result.failure.summary).toBe('PSL to SQL contract interpretation failed');
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'PSL_AMBIGUOUS_BACKRELATION',
          message: expect.stringContaining('Employee.reports'),
        }),
      ]),
    );
  });

  it('accepts Prisma relation map argument and records foreign key constraint name', () => {
    const result = interpretSqlContract(
      `model Team {
  id Int @id @map("team_id")
  members Member[]
  @@map("org_team")
}

model Member {
  id Int @id @map("member_id")
  teamId Int @map("team_ref")
  team Team @relation(fields: [teamId], references: [id], map: "team_member_team_ref_fkey")

  @@map("team_member")
}
`,
      { ...baseInput },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.roots).toEqual({
      org_team: crossRef('Team', 'public'),
      team_member: crossRef('Member', 'public'),
    });

    const storage = sqlStorageFromSuccessfulSqlInterpretation(result.value);
    const memberTable = unboundTables(storage)['team_member'];
    expect(memberTable).toBeDefined();
    const fks = memberTable?.foreignKeys ?? [];
    expect(fks.length).toBe(1);
    expect(fks[0]).toMatchObject({ name: 'team_member_team_ref_fkey' });
  });

  it('defaults a relation foreign key to a required backing index', () => {
    const result = interpretSqlContract(
      `model Team {
  id Int @id
  members Member[]
}

model Member {
  id Int @id
  teamId Int
  team Team @relation(fields: [teamId], references: [id])
}
`,
      { ...baseInput },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const storage = sqlStorageFromSuccessfulSqlInterpretation(result.value);
    const memberTable = unboundTables(storage)['Member'];
    const fks = memberTable?.foreignKeys ?? [];
    expect(fks[0]).toMatchObject({ index: { name: 'Member_teamId_idx_f2b72ab3' } });
    expect(memberTable?.indexes).toEqual([
      {
        name: 'Member_teamId_idx_f2b72ab3',
        prefix: 'Member_teamId_idx',
        columns: ['teamId'],
        unique: false,
      },
    ]);
  });

  it('opts a relation foreign key out of its backing index via index: false', () => {
    const result = interpretSqlContract(
      `model Team {
  id Int @id
  members Member[]
}

model Member {
  id Int @id
  teamId Int
  team Team @relation(fields: [teamId], references: [id], index: false)
}
`,
      { ...baseInput },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const storage = sqlStorageFromSuccessfulSqlInterpretation(result.value);
    const memberTable = unboundTables(storage)['Member'];
    const fks = memberTable?.foreignKeys ?? [];
    expect(fks[0]).not.toHaveProperty('index');
    expect(memberTable?.indexes).toEqual([]);
  });

  it('rejects index on a backrelation list field', () => {
    const result = interpretSqlContract(
      `model Team {
  id Int @id
  members Member[] @relation(index: false)
}

model Member {
  id Int @id
  teamId Int
  team Team @relation(fields: [teamId], references: [id])
}
`,
      { ...baseInput },
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'PSL_INVALID_RELATION_ATTRIBUTE',
          message: expect.stringContaining('cannot declare onDelete/onUpdate/index'),
        }),
      ]),
    );
  });

  it('returns diagnostics for unsupported referential action tokens', () => {
    const result = interpretSqlContract(
      `model User {
  id Int @id
}

model Post {
  id Int @id
  userId Int
  author User @relation(fields: [userId], references: [id], onDelete: WeirdAction)
}
`,
      {
        ...baseInput,
        controlMutationDefaults: builtinControlMutationDefaults,
      },
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(result.failure.summary).toBe('PSL to SQL contract interpretation failed');
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'PSL_INVALID_ATTRIBUTE_SYNTAX',
          sourceId: 'schema.prisma',
        }),
      ]),
    );
  });

  it('returns diagnostics when relation fields reference unknown local fields', () => {
    const result = interpretSqlContract(
      `model User {
  id Int @id
}

model Post {
  id Int @id
  userId Int
  user User @relation(fields: [missingUserId], references: [id])
}
`,
      {
        ...baseInput,
        controlMutationDefaults: builtinControlMutationDefaults,
      },
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.summary).toBe('Schema has 1 error');
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'PSL_UNRESOLVED_REFERENCE',
          message: expect.stringContaining('Cannot find field "missingUserId" on "Post"'),
        }),
      ]),
    );
  });

  it('returns diagnostics when relation references target unknown fields', () => {
    const result = interpretSqlContract(
      `model User {
  id Int @id
}

model Post {
  id Int @id
  userId Int
  user User @relation(fields: [userId], references: [missingId])
}
`,
      {
        ...baseInput,
        controlMutationDefaults: builtinControlMutationDefaults,
      },
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.summary).toBe('Schema has 1 error');
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'PSL_UNRESOLVED_REFERENCE',
          message: expect.stringContaining(
            'Cannot find field "missingId" on the type of "Post.user"',
          ),
        }),
      ]),
    );
  });

  it('returns diagnostics when relation fields repeats a column name', () => {
    const result = interpretSqlContract(
      `model User {
  id Int @id
}

model Post {
  id Int @id
  userId Int
  user User @relation(fields: [userId, userId], references: [id])
}
`,
      {
        ...baseInput,
        controlMutationDefaults: builtinControlMutationDefaults,
      },
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.summary).toBe('PSL to SQL contract interpretation failed');
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'PSL_INVALID_ATTRIBUTE_SYNTAX',
          message: expect.stringContaining('Duplicate'),
        }),
      ]),
    );
  });

  it('returns diagnostics when relation omits required fields argument', () => {
    const result = interpretSqlContract(
      `model User {
  id Int @id
}

model Post {
  id Int @id
  userId Int
  user User @relation(references: [id])
}
`,
      {
        ...baseInput,
        controlMutationDefaults: builtinControlMutationDefaults,
      },
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.summary).toBe('PSL to SQL contract interpretation failed');
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'PSL_INVALID_ATTRIBUTE_SYNTAX',
          message: 'Relation field "Post.user" requires fields and references arguments',
        }),
      ]),
    );
  });
});
