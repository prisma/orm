import type { SqlStorage } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import { diagnosticsOf, interpret, tablesOf } from './sti-variant-support';

const personOf = (attributes: string) => `model Person {
  id    Int    @id
  kind  String
  email String @unique

  @@discriminator(kind)
${attributes}
}`;

const person = personOf('  @@map("person")');

const staffOf = (body: string) => `model Staff {
  personId Int @map("id")
${body}
  @@base(Person, "staff")
}`;

const staff = staffOf('  notes Note[]');

const noteToStaff = `model Note {
  id      Int   @id
  staffId Int
  staff   Staff @relation(fields: [staffId], references: [personId])
}`;

function contractOf(schema: string) {
  const result = interpret(schema);
  if (!result.ok) throw new Error(JSON.stringify(result.failure.diagnostics));
  return result.value;
}

describe('a relation whose target is a single-table variant', () => {
  it('refuses the relation of the issue, whose referenced column only a unique index with a condition covers', () => {
    const schema = `model Person {
  id   Int    @id
  kind String
  @@discriminator(kind)
  @@map("person")
}

model Staff {
  badge String?
  notes Note[]
  @@base(Person, "staff")
  @@index([badge], unique: true, where: sql\`kind = 'staff'\`)
}

model Note {
  id         Int    @id
  staffBadge String
  staff      Staff  @relation(fields: [staffBadge], references: [badge])
}`;

    expect(diagnosticsOf(schema)).toEqual([
      expect.objectContaining({
        code: 'PSL_UNKEYED_REFERENCE_TO_STI_VARIANT',
        message:
          'Relation field "Note.staff" references (badge) of model "Staff", which shares its base model "Person"\'s storage table (single-table inheritance via @@base). No primary key or unique constraint of that table has exactly these columns in this order, and a unique index with a where condition does not count. A relation to a single-table variant must reference the columns of a primary key or a unique constraint of that table, in the order the key lists them, because that is what a database needs to enforce its foreign key; a field the variant inherits cannot be referenced yet.',
        span: expect.objectContaining({
          start: expect.objectContaining({
            offset: schema.indexOf('@relation(fields: [staffBadge]'),
          }),
        }),
      }),
    ]);
  });

  it('gets a foreign key to the primary key of the base table', () => {
    const tables = tablesOf([person, staff, noteToStaff].join('\n\n'));

    expect(Object.keys(tables).sort()).toEqual(['Note', 'person']);
    expect(tables['Note']?.foreignKeys).toMatchObject([
      {
        source: { columns: ['staffId'] },
        target: { namespaceId: 'public', tableName: 'person', columns: ['id'] },
      },
    ]);
  });

  describe('to a composite primary key of the base table', () => {
    const schemaReferencing = (references: string) => `model Member {
  tenant Int
  person Int
  kind   String

  @@id([tenant, person])
  @@discriminator(kind)
  @@map("member")
}

model Worker {
  org    Int    @map("tenant")
  worker Int    @map("person")
  tasks  Task[]

  @@base(Member, "worker")
}

model Task {
  id     Int    @id
  first  Int
  second Int
  worker Worker @relation(fields: [first, second], references: [${references}])
}`;

    it('gets a foreign key that lists the columns in the order of the key', () => {
      const tables = tablesOf(schemaReferencing('org, worker'));

      expect(tables['Task']?.foreignKeys).toMatchObject([
        {
          source: { columns: ['first', 'second'] },
          target: { tableName: 'member', columns: ['tenant', 'person'] },
        },
      ]);
    });

    it('refuses a reference that lists the columns of the key in another order', () => {
      const schema = schemaReferencing('worker, org');

      expect(diagnosticsOf(schema)).toEqual([
        expect.objectContaining({
          code: 'PSL_UNKEYED_REFERENCE_TO_STI_VARIANT',
          message: expect.stringContaining(
            'references (person, tenant) of model "Worker", which shares its base model "Member"',
          ),
        }),
      ]);
    });
  });

  it('gets a foreign key to a unique constraint of the base table', () => {
    const tables = tablesOf(
      [
        person,
        staffOf('  contactEmail String @map("email")\n  notes        Note[]'),
        noteToStaff
          .replace('staffId Int', 'staffId String')
          .replace('[personId]', '[contactEmail]'),
      ].join('\n\n'),
    );

    expect(tables['Note']?.foreignKeys).toMatchObject([
      { target: { tableName: 'person', columns: ['email'] } },
    ]);
  });

  it('gets a foreign key to the default table of a base model without @@map', () => {
    const tables = tablesOf([personOf(''), staff, noteToStaff].join('\n\n'));

    expect(Object.keys(tables).sort()).toEqual(['Note', 'Person']);
    expect(tables['Note']?.foreignKeys).toMatchObject([
      { target: { tableName: 'Person', columns: ['id'] } },
    ]);
  });

  it('pairs the back-relation on the variant and relates the domain model to the variant', () => {
    const contract = contractOf([person, staff, noteToStaff].join('\n\n'));
    const models = contract.domain.namespaces['public']?.models;

    expect(models?.['Note']?.relations['staff']).toMatchObject({
      to: { model: 'Staff', namespace: 'public' },
      on: { localFields: ['staffId'], targetFields: ['personId'] },
    });
    expect(models?.['Staff']?.relations['notes']).toMatchObject({
      to: { model: 'Note', namespace: 'public' },
      on: { localFields: ['personId'], targetFields: ['staffId'] },
    });
    expect(models?.['Staff']?.storage).toMatchObject({ table: 'person' });
  });

  it('gets a foreign key to the base table for each variant of the same base', () => {
    const contractor = `model Contractor {
  personId Int       @map("id")
  invoices Invoice[]

  @@base(Person, "contractor")
}`;
    const invoice = `model Invoice {
  id           Int        @id
  contractorId Int
  contractor   Contractor @relation(fields: [contractorId], references: [personId])
}`;
    const tables = tablesOf([person, staff, contractor, noteToStaff, invoice].join('\n\n'));

    expect(Object.keys(tables).sort()).toEqual(['Invoice', 'Note', 'person']);
    expect(tables['Note']?.foreignKeys).toMatchObject([{ target: { tableName: 'person' } }]);
    expect(tables['Invoice']?.foreignKeys).toMatchObject([
      { target: { tableName: 'person', columns: ['id'] } },
    ]);
  });

  it('keeps the foreign key a variant declares to another variant on the base table', () => {
    const mentoredStaff = staffOf(`  notes    Note[]
  mentorId Int?
  mentor   Staff?  @relation("Mentor", fields: [mentorId], references: [personId])
  mentees  Staff[] @relation("Mentor")`);
    const tables = tablesOf([person, mentoredStaff, noteToStaff].join('\n\n'));

    expect(tables['person']?.foreignKeys).toMatchObject([
      { source: { columns: ['mentorId'] }, target: { tableName: 'person', columns: ['id'] } },
    ]);
  });

  it('gets a foreign key to the base table for a one-to-one relation', () => {
    const tables = tablesOf(
      [
        person,
        staffOf('  note Note?'),
        noteToStaff.replace('staffId Int', 'staffId Int @unique'),
      ].join('\n\n'),
    );

    expect(tables['Note']?.foreignKeys).toMatchObject([
      { target: { tableName: 'person', columns: ['id'] } },
    ]);
  });

  it('gets a foreign key to the base table from a junction model', () => {
    const team = `model Team {
  id      Int          @id
  members Membership[]
}`;
    const membership = `model Membership {
  staffId Int
  teamId  Int
  staff   Staff @relation(fields: [staffId], references: [personId])
  team    Team  @relation(fields: [teamId], references: [id])

  @@id([staffId, teamId])
}`;
    const tables = tablesOf(
      [person, staffOf('  members Membership[]'), team, membership].join('\n\n'),
    );

    expect(tables['Membership']?.foreignKeys).toMatchObject([
      { target: { tableName: 'person', columns: ['id'] } },
      { target: { tableName: 'Team', columns: ['id'] } },
    ]);
  });

  it('gets a foreign key to the base table from another namespace', () => {
    const auditNote = `namespace audit {
  model Note {
    id      Int          @id
    staffId Int
    staff   public.Staff @relation(fields: [staffId], references: [personId])
  }
}`;
    const storage = contractOf([person, staffOf(''), auditNote].join('\n\n')).storage as SqlStorage;

    expect(storage.namespaces['audit']?.entries.table?.['Note']?.foreignKeys).toMatchObject([
      { target: { namespaceId: 'public', tableName: 'person', columns: ['id'] } },
    ]);
  });

  it('gets a foreign key to the own table of a multi-table variant', () => {
    const mtiStaff = `model Staff {
  badge String  @unique
  notes Note[]

  @@base(Person, "staff")
  @@map("staff")
}`;
    const tables = tablesOf(
      [
        person,
        mtiStaff,
        noteToStaff.replace('staffId Int', 'staffId String').replace('[personId]', '[badge]'),
      ].join('\n\n'),
    );

    expect(Object.keys(tables).sort()).toEqual(['Note', 'person', 'staff']);
    expect(tables['Note']?.foreignKeys).toMatchObject([
      { target: { tableName: 'staff', columns: ['badge'] } },
    ]);
  });

  it('cannot yet reference a field the variant inherits from its base', () => {
    const schema = [person, staff, noteToStaff.replace('[personId]', '[id]')].join('\n\n');

    expect(diagnosticsOf(schema)).toContainEqual(
      expect.objectContaining({
        code: 'PSL_UNRESOLVED_REFERENCE',
        message: 'Cannot find field "id" on the type of "Note.staff"',
      }),
    );
  });

  it('still refuses a reference to a field the variant does not have', () => {
    const schema = [person, staff, noteToStaff.replace('[personId]', '[missing]')].join('\n\n');

    expect(diagnosticsOf(schema)).toContainEqual(
      expect.objectContaining({
        code: 'PSL_UNRESOLVED_REFERENCE',
        message: 'Cannot find field "missing" on the type of "Note.staff"',
      }),
    );
  });
});
