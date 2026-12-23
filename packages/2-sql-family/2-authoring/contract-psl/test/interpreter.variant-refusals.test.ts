import { describe, expect, it } from 'vitest';
import { modelsOf } from './fixtures';
import {
  actor,
  contactOf,
  diagnosticsOf,
  humanWithContact,
  interpret,
  tablesOf,
} from './sti-variant-support';

const task = (fields = '') => `model Task {
  id    Int    @id @default(autoincrement())
  title String
  type  String
${fields}
  @@discriminator(type)
  @@map("tasks")
}`;

const at = (schema: string, text: string, from = 0) =>
  expect.objectContaining({
    start: expect.objectContaining({ offset: schema.indexOf(text, from) }),
  });

describe('a variant field that restates a base field', () => {
  const modelOf = (schema: string, name: string) => {
    const result = interpret(schema);
    if (!result.ok) throw new Error(JSON.stringify(result.failure.diagnostics));
    return modelsOf(result.value)[name];
  };

  it('is accepted on a shared-table variant when it restates the field exactly, and the variant inherits it', () => {
    const schema = `${task()}

model Bug {
  title    String
  severity String

  @@base(Task, "bug")
}`;
    expect(Object.keys(modelOf(schema, 'Bug')?.fields ?? {})).toEqual(['severity']);
    expect(Object.keys(tablesOf(schema)['tasks']?.columns ?? {}).sort()).toEqual([
      'id',
      'severity',
      'title',
      'type',
    ]);
  });

  it('is accepted on an own-table variant when it restates a field exactly, and its table has no column for it', () => {
    const schema = `${task()}

model Feature {
  id       Int    @id @default(autoincrement())
  title    String
  priority Int

  @@base(Task, "feature")
  @@map("features")
}`;
    expect(Object.keys(modelOf(schema, 'Feature')?.fields ?? {})).toEqual(['priority']);
    expect(Object.keys(tablesOf(schema)['features']?.columns ?? {}).sort()).toEqual([
      'id',
      'priority',
    ]);
  });

  it('is refused on a shared-table variant when its type differs, at the field', () => {
    const schema = `${task()}

model Bug {
  title Int

  @@base(Task, "bug")
}`;
    expect(diagnosticsOf(schema)).toEqual([
      expect.objectContaining({
        code: 'PSL_VARIANT_FIELD_DIFFERS_FROM_BASE',
        message:
          'Field "Bug.title" restates field "title" of base model "Task" with a different type. A variant\'s rows hold its base\'s fields, so declare it exactly as the base does, or remove it from the variant.',
        span: at(schema, 'title Int'),
      }),
    ]);
  });

  it('is refused on an own-table variant, naming each difference', () => {
    const schema = `${task()}

model Feature {
  title String? @map("heading")

  @@base(Task, "feature")
  @@map("features")
}`;
    expect(diagnosticsOf(schema)).toEqual([
      expect.objectContaining({
        code: 'PSL_VARIANT_FIELD_DIFFERS_FROM_BASE',
        message:
          'Field "Feature.title" restates field "title" of base model "Task" with a different @map and optionality. A variant\'s rows hold its base\'s fields, so declare it exactly as the base does, or remove it from the variant.',
      }),
    ]);
  });

  it('is refused when its default differs', () => {
    const schema = `${task()}

model Bug {
  title String @default("untitled")

  @@base(Task, "bug")
}`;
    expect(diagnosticsOf(schema)).toEqual([
      expect.objectContaining({
        code: 'PSL_VARIANT_FIELD_DIFFERS_FROM_BASE',
        message: expect.stringContaining('with a different default.'),
      }),
    ]);
  });

  it('is refused when it restates a relation field of the base', () => {
    const schema = `model Person {
  id    Int    @id
  tasks Task[]
  bugs  Bug[]
}

${task('  owner   Person? @relation(fields: [ownerId], references: [id])\n  ownerId Int?\n')}

model Bug {
  owner   Person? @relation(fields: [ownerId], references: [id])
  ownerId Int?

  @@base(Task, "bug")
}`;
    expect(diagnosticsOf(schema)).toEqual([
      expect.objectContaining({
        code: 'PSL_VARIANT_FIELD_DIFFERS_FROM_BASE',
        message:
          'Field "Bug.owner" restates relation field "owner" of base model "Task". A variant inherits its base\'s fields and relations; remove "owner" from "Bug", or give it another name.',
        span: at(schema, 'owner   Person?', schema.indexOf('model Bug')),
      }),
    ]);
  });

  it('is refused when a relation field restates a scalar base field, saying which side is the relation', () => {
    const schema = `model Person {
  id   Int  @id
  bugs Bug[]
}

${task('  owner Int?\n')}

model Bug {
  owner   Person? @relation(fields: [ownerId], references: [id])
  ownerId Int?

  @@base(Task, "bug")
}`;
    expect(diagnosticsOf(schema)).toEqual([
      expect.objectContaining({
        code: 'PSL_VARIANT_FIELD_DIFFERS_FROM_BASE',
        message:
          'Field "Bug.owner" restates field "owner" of base model "Task" as a relation. A variant inherits its base\'s fields and relations; remove "owner" from "Bug", or give it another name.',
      }),
    ]);
  });

  describe('a field restated exactly that the own-table variant also uses', () => {
    const feature = (body: string) => `model Feature {
  title String${body}

  @@base(Task, "feature")
  @@map("features")
}`;
    const usesMessage = (listedBy: string, what: string) =>
      `Field "Feature.title" restates field "title" of base model "Task", so "Feature" inherits it, but its ${listedBy} uses it, and the table of "Feature" has no column for an inherited field. Declare the ${what} on "Task", or use a field of "Feature" of its own.`;

    it('is refused when the variant declares it unique, at @unique', () => {
      const schema = `${task()}\n\n${feature(' @unique')}`;
      expect(diagnosticsOf(schema)).toEqual([
        expect.objectContaining({
          code: 'PSL_VARIANT_CONSTRAINT_ON_INHERITED_FIELD',
          message: usesMessage('@unique', 'unique constraint'),
          span: at(schema, '@unique'),
        }),
      ]);
    });

    it('is accepted when the variant indexes the base key it restates, which its table joins on', () => {
      const schema = `${task()}

model Feature {
  id       Int @id @default(autoincrement())
  priority Int

  @@index([priority, id])
  @@base(Task, "feature")
  @@map("features")
}`;
      expect(interpret(schema).ok).toBe(true);
    });

    it('is refused when the variant indexes it, at @@index', () => {
      const schema = `${task()}\n\n${feature('\n  @@index([title])')}`;
      expect(diagnosticsOf(schema)).toEqual([
        expect.objectContaining({
          code: 'PSL_VARIANT_CONSTRAINT_ON_INHERITED_FIELD',
          message: usesMessage('@@index', 'index'),
          span: at(schema, '@@index([title])'),
        }),
      ]);
    });

    it('is refused when a relation of the variant uses the base key it restates', () => {
      const schema = `model Person {
  id       Int       @id
  features Feature[]
}

${task()}

model Feature {
  id     Int    @id @default(autoincrement())
  person Person @relation(fields: [id], references: [id])

  @@base(Task, "feature")
  @@map("features")
}`;
      expect(diagnosticsOf(schema)).toEqual([
        expect.objectContaining({
          code: 'PSL_VARIANT_CONSTRAINT_ON_INHERITED_FIELD',
          message:
            'Field "Feature.id" restates field "id" of base model "Task", so "Feature" inherits it, but its @relation uses it, and a relation of a variant cannot use a field it inherits yet. Declare the relation on "Task", or use a field of "Feature" of its own.',
          span: at(schema, '@relation(fields: [id]'),
        }),
      ]);
    });

    it('is refused when a relation of the variant uses it, with a diagnostic', () => {
      const schema = `model Person {
  id       Int       @id
  features Feature[]
}

${task('  ownerId Int?\n')}

model Feature {
  ownerId Int?
  boss    Person? @relation(fields: [ownerId], references: [id])

  @@base(Task, "feature")
  @@map("features")
}`;
      expect(diagnosticsOf(schema)).toEqual([
        expect.objectContaining({
          code: 'PSL_VARIANT_CONSTRAINT_ON_INHERITED_FIELD',
          message: expect.stringContaining(
            'Field "Feature.ownerId" restates field "ownerId" of base model "Task", so "Feature" inherits it, but its',
          ),
        }),
      ]);
    });
  });

  it('is refused when a shared-table variant field is stored in the column of a base field', () => {
    const schema = `${task()}

model Bug {
  heading Int @map("title")

  @@base(Task, "bug")
}`;
    expect(diagnosticsOf(schema)).toEqual([
      expect.objectContaining({
        code: 'PSL_DUPLICATE_STORED_NAME',
        message:
          'Fields "Task.title" and "Bug.heading" are both stored in column "title", and "Bug" shares the table of its base model "Task" (single-table inheritance), so its rows hold the base\'s fields too. Give each field its own column with @map.',
        span: at(schema, 'heading Int'),
      }),
    ]);
  });

  it('accepts an own-table variant field on a column with the name of a base column', () => {
    const schema = `${task()}

model Feature {
  heading Int @map("title")

  @@base(Task, "feature")
  @@map("features")
}`;
    expect(interpret(schema).ok).toBe(true);
  });
});

describe('a column two shared-table variants map', () => {
  it('accepts one type', () => {
    const schema = `${task()}

model Bug {
  note String

  @@base(Task, "bug")
}

model Chore {
  note String?

  @@base(Task, "chore")
}`;
    expect(interpret(schema).ok).toBe(true);
  });

  it('is refused with different types, at the later field, naming both models', () => {
    const schema = `${task()}

model Bug {
  note String

  @@base(Task, "bug")
}

model Chore {
  remark Int @map("note")

  @@base(Task, "chore")
}`;
    expect(diagnosticsOf(schema)).toEqual([
      expect.objectContaining({
        code: 'PSL_VARIANT_COLUMN_TYPE_CONFLICT',
        message:
          'Field "Chore.remark" maps column "note" as "Int", but field "Bug.note" maps it as "String". "Bug" and "Chore" share the table of "Task" (single-table inheritance), and a column has one type. Give one of the fields a column of its own with @map, or give both the same type.',
        span: at(schema, 'remark Int'),
      }),
    ]);
  });

  it('is refused when one variant maps it as a list and the other as one value', () => {
    const schema = `${task()}

model Bug {
  tags String[]

  @@base(Task, "bug")
}

model Chore {
  tags String

  @@base(Task, "chore")
}`;
    expect(diagnosticsOf(schema)).toEqual([
      expect.objectContaining({
        code: 'PSL_VARIANT_COLUMN_TYPE_CONFLICT',
        message:
          'Field "Chore.tags" maps column "tags" as "String", but field "Bug.tags" maps it as "String[]". "Bug" and "Chore" share the table of "Task" (single-table inheritance), and a column has one type. Give one of the fields a column of its own with @map, or give both the same type.',
      }),
    ]);
  });
});

describe('an own-table variant field on the base key column under another name', () => {
  it.each([
    ['of the type of the base key', 'key Int @id @map("id")'],
    ['without a primary key', 'key Int @map("id")'],
    ['that is optional', 'key Int? @map("id")'],
    ['of another type', 'key String @id @map("id")'],
  ])('is refused at the field: one %s', (_what, written) => {
    const schema = `${task()}

model Feature {
  ${written}

  @@base(Task, "feature")
  @@map("features")
}`;
    expect(diagnosticsOf(schema)).toEqual([
      expect.objectContaining({
        code: 'PSL_DUPLICATE_STORED_NAME',
        message:
          'Fields "Task.id" and "Feature.key" are both stored in column "id". "Feature" inherits "id", the key of its base model "Task", and its table gets that column to join on. Remove "key" from "Feature", or give it its own column with @map.',
        span: at(schema, 'key '),
      }),
    ]);
  });
});

describe('a variant with its own table', () => {
  it('is refused when its base has no primary key, at @@map', () => {
    const schema = `model Task {
  code String @unique
  type String

  @@discriminator(type)
  @@map("tasks")
}

model Feature {
  priority Int

  @@base(Task, "feature")
  @@map("features")
}`;
    expect(diagnosticsOf(schema)).toEqual([
      expect.objectContaining({
        code: 'PSL_VARIANT_TABLE_NEEDS_BASE_KEY',
        message:
          'Model "Feature" has a table of its own, joined to its base model "Task" by the primary key of "Task", but "Task" has no @id or @@id. Give "Task" a primary key, or remove @@map from "Feature" to store it in the table of "Task".',
        span: at(schema, '@@map("features")'),
      }),
    ]);
  });
});

describe('autoincrement() on a shared-table variant', () => {
  it('is refused at the @default', () => {
    const schema = `${task()}

model Bug {
  seq Int @default(autoincrement())

  @@base(Task, "bug")
}`;
    expect(diagnosticsOf(schema)).toEqual([
      expect.objectContaining({
        code: 'PSL_VARIANT_SHARED_AUTOINCREMENT',
        message:
          'Field "Bug.seq" uses @default(autoincrement()), but "Bug" shares the table of its base model "Task" (single-table inheritance), where its column holds null for the rows of other variants, and a column filled from a sequence cannot. Declare the field on "Task", or give "Bug" a table of its own with @@map.',
        span: at(schema, '@default(autoincrement())', schema.indexOf('model Bug')),
      }),
    ]);
  });

  it('is accepted on an own-table variant', () => {
    const schema = `${task()}

model Feature {
  seq Int @default(autoincrement())

  @@base(Task, "feature")
  @@map("features")
}`;
    expect(interpret(schema).ok).toBe(true);
  });
});

describe('a generated value on a shared-table variant', () => {
  const seenAt = (attribute: string) => `  seenAt DateTime ${attribute}`;
  const bug = (field: string, attributes = '') => `model Bug {
${field}

  @@base(Task, "bug")
${attributes}
}`;

  it.each(['@onCreate(now())', '@onUpdate(now())'])(
    'is refused with %s, at the field',
    (attribute) => {
      const schema = [task(), bug(seenAt(attribute))].join('\n\n');
      expect(diagnosticsOf(schema)).toEqual([
        expect.objectContaining({
          code: 'PSL_GENERATOR_ON_VARIANT_FIELD',
          message:
            'Field "Bug.seenAt" generates a value, but "Bug" shares the table of its base model "Task" (single-table inheritance), where a generated value is written to the rows of every variant. Declare the field on "Task", or give "Bug" a table of its own with @@map.',
          span: at(schema, `seenAt DateTime ${attribute}`),
        }),
      ]);
    },
  );

  it.each([
    ['on an own-table variant', task(), '  @@map("bugs")', 'bugs'],
    ['when it restates a base field exactly', task(seenAt('@onCreate(now())')), '', 'tasks'],
  ])('is accepted %s', (_case, base, attributes, entry) => {
    const result = interpret([base, bug(seenAt('@onCreate(now())'), attributes)].join('\n\n'));
    if (!result.ok) throw new Error(JSON.stringify(result.failure.diagnostics));
    expect(result.value.execution?.mutations.defaults).toMatchObject([
      { ref: { entry, field: 'seenAt' } },
    ]);
  });
});

describe('a relation of a shared-table variant over a field it restates exactly', () => {
  it('is refused when the base declares the same foreign key, instead of failing to build', () => {
    const schema = [
      contactOf('  actors Actor[] @relation("ActorOwner")'),
      actor.replace(
        'kind String',
        'kind      String\n  owner     Contact @relation("ActorOwner", fields: [contactId], references: [id], onDelete: Cascade)\n  contactId Int',
      ),
      humanWithContact(''),
    ].join('\n\n');
    expect(diagnosticsOf(schema)).toEqual([
      expect.objectContaining({
        code: 'PSL_VARIANT_CONSTRAINT_ON_INHERITED_FIELD',
        message:
          'Field "HumanActor.contactId" restates field "contactId" of base model "Actor", so "HumanActor" inherits it, but its relation uses it, and "Actor" already declares that relation\'s foreign key. Declare the relation on "Actor", or use a field of "HumanActor" of its own.',
        span: expect.objectContaining({
          start: expect.objectContaining({ offset: schema.indexOf('@relation("Human", fields') }),
        }),
      }),
    ]);
  });
});

describe('a two-column relation of a shared-table variant over fields it restates exactly', () => {
  it('is refused when the base declares the same foreign key with its column pairs in another order', () => {
    const schema = `model Person {
  tenantId Int
  id       Int
  actors   Actor[]      @relation("ActorOwner")
  humans   HumanActor[] @relation("Human")

  @@id([tenantId, id])
}

model Actor {
  id       Int    @id
  kind     String
  tenantId Int
  ownerId  Int
  owner    Person @relation("ActorOwner", fields: [tenantId, ownerId], references: [tenantId, id])

  @@discriminator(kind)
  @@map("actor")
}

model HumanActor {
  tenantId Int
  ownerId  Int
  person   Person @relation("Human", fields: [ownerId, tenantId], references: [id, tenantId])

  @@base(Actor, "human")
}`;
    expect(diagnosticsOf(schema)).toEqual([
      expect.objectContaining({
        code: 'PSL_VARIANT_CONSTRAINT_ON_INHERITED_FIELD',
        span: expect.objectContaining({
          start: expect.objectContaining({ offset: schema.indexOf('@relation("Human", fields') }),
        }),
      }),
    ]);
  });
});

describe('a relation that references a field a variant restates exactly', () => {
  it('is refused at the relation, pointing to the base field', () => {
    const schema = `${task()}

model Bug {
  id       Int    @id @default(autoincrement())
  severity String
  posts    Post[]

  @@base(Task, "bug")
}

model Post {
  id    Int @id
  bugId Int
  bug   Bug @relation(fields: [bugId], references: [id])
}`;
    expect(diagnosticsOf(schema)).toEqual([
      expect.objectContaining({
        code: 'PSL_VARIANT_CONSTRAINT_ON_INHERITED_FIELD',
        message:
          'A relation of "Post" references field "Bug.id", which "Bug" restates exactly and so inherits from its base model "Task". A relation cannot reference a field a variant inherits yet; reference "Task.id" instead.',
        span: expect.objectContaining({
          start: expect.objectContaining({ offset: schema.indexOf('@relation(fields: [bugId]') }),
        }),
      }),
    ]);
  });
});
