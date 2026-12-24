import type { SqlStorage } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import { diagnosticsOf, interpret, tablesOf } from './sti-variant-support';

const personWith = (body: string) => `model Person {
  id   Int    @id
  kind String
${body}
  @@discriminator(kind)
  @@map("person")
}`;

const person = personWith('');

const staffWith = (body: string) => `model Staff {
  badge String?
${body}
  @@base(Person, "staff")
}`;

const noteReferencing = (field: string, type = 'String', name = '') => `model Note {
  id       Int    @id
  staffKey ${type}
  staff    Staff  @relation(${name}fields: [staffKey], references: [${field}])
}`;

const mentor = `  mentorBadge String?
  mentor      Staff?  @relation(fields: [mentorBadge], references: [badge])`;

const codesOf = (...models: readonly string[]) =>
  diagnosticsOf(models.join('\n\n')).map((diagnostic) => diagnostic.code);

describe('a relation whose target is a single-table variant', () => {
  it('is refused when it references a field of the variant, even one that a unique index with a condition covers', () => {
    const schema = [
      person,
      staffWith("  notes Note[]\n\n  @@index([badge], unique: true, where: sql`kind = 'staff'`)"),
      noteReferencing('badge'),
    ].join('\n\n');

    expect(diagnosticsOf(schema)).toEqual([
      expect.objectContaining({
        code: 'PSL_RELATION_TO_STI_VARIANT',
        message:
          'Relation field "Note.staff" references model "Staff", which shares the table of its base model "Person" (single-table inheritance). A relation cannot reference such a variant yet: its foreign key needs a primary key or a unique constraint, and those of this table are all on fields of "Person". Point the relation at "Person" instead.',
        span: expect.objectContaining({
          start: expect.objectContaining({
            offset: schema.indexOf('@relation(fields: [staffKey]'),
          }),
        }),
      }),
    ]);
  });

  it.each([
    ['no name', '', ''],
    ['a name', '"Author", ', ' @relation("Author")'],
    ['a name as a named argument', 'name: "Author", ', ' @relation(name: "Author")'],
  ])(
    'is refused when it references a field the variant inherits, which is also not found, and its list field is not reported as orphaned, with %s',
    (_case, name, listAttribute) => {
      expect(
        codesOf(
          person,
          staffWith(`  notes Note[]${listAttribute}`),
          noteReferencing('id', 'Int', name),
        ),
      ).toEqual(['PSL_UNRESOLVED_REFERENCE', 'PSL_RELATION_TO_STI_VARIANT']);
    },
  );

  it('is refused when it is one-to-one', () => {
    expect(
      codesOf(person, staffWith('  note  Note?'), noteReferencing('badge', 'String @unique')),
    ).toEqual(['PSL_RELATION_TO_STI_VARIANT']);
  });

  it('is refused when a junction model declares it', () => {
    const team = `model Team {
  id      Int          @id
  members Membership[]
}`;
    const membership = `model Membership {
  staffBadge String
  teamId     Int
  staff      Staff @relation(fields: [staffBadge], references: [badge])
  team       Team  @relation(fields: [teamId], references: [id])

  @@id([staffBadge, teamId])
}`;

    expect(codesOf(person, staffWith('  members Membership[]'), team, membership)).toEqual([
      'PSL_RELATION_TO_STI_VARIANT',
    ]);
  });

  it.each([
    ['the variant itself', [person, staffWith(mentor)]],
    ['its base', [personWith(mentor), staffWith('')]],
    [
      'another variant of its base',
      [person, staffWith(''), `model Guest {\n${mentor}\n\n  @@base(Person, "guest")\n}`],
    ],
  ])('is refused when %s declares it', (_declaring, models) => {
    expect(codesOf(...models)).toEqual(['PSL_RELATION_TO_STI_VARIANT']);
  });

  it('is left to the refusal that asks for @@map when the base is in another namespace', () => {
    const people = `namespace people {\n${person}\n}`;
    const staff = staffWith('').replace('Person', 'people.Person');

    expect(codesOf(people, staff, noteReferencing('badge'))).toEqual([
      'PSL_BASE_IN_OTHER_NAMESPACE_WITHOUT_MAP',
    ]);
  });

  it('names the base so that it resolves from another namespace, where it is accepted', () => {
    const schemaPointingAt = (target: string, field: string, type: string) =>
      [
        person,
        staffWith(''),
        `namespace audit {
  model Note {
    id    Int @id
    key   ${type}
    about ${target} @relation(fields: [key], references: [${field}])
  }
}`,
      ].join('\n\n');

    expect(diagnosticsOf(schemaPointingAt('public.Staff', 'badge', 'String'))).toEqual([
      expect.objectContaining({
        code: 'PSL_RELATION_TO_STI_VARIANT',
        message: expect.stringContaining('Point the relation at "public.Person" instead.'),
      }),
    ]);

    const result = interpret(schemaPointingAt('public.Person', 'id', 'Int'));
    if (!result.ok) throw new Error(JSON.stringify(result.failure.diagnostics));
    const storage = result.value.storage as SqlStorage;
    expect(storage.namespaces['audit']?.entries.table?.['Note']?.foreignKeys).toMatchObject([
      { target: { namespaceId: 'public', tableName: 'person', columns: ['id'] } },
    ]);
  });
});

describe('a relation whose target is a multi-table variant', () => {
  it('gets a foreign key to the own table of the variant', () => {
    const ownTableStaff = `model Staff {
  badge String @unique
  notes Note[]

  @@base(Person, "staff")
  @@map("staff")
}`;
    const tables = tablesOf([person, ownTableStaff, noteReferencing('badge')].join('\n\n'));

    expect(tables['Note']?.foreignKeys).toMatchObject([
      { target: { tableName: 'staff', columns: ['badge'] } },
    ]);
  });
});
