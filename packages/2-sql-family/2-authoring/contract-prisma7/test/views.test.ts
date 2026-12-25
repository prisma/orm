import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import { prisma7PostgresBinding } from '@internal/target-postgres/prisma7-binding';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { structuredError } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import { interpretSchemaText, interpretSchemaTextResult } from './support';

const datasource = (relationMode?: 'prisma') => `datasource db {
  provider = "postgresql"${relationMode === undefined ? '' : `\n  relationMode = "${relationMode}"`}
}
`;

function read(schema: string) {
  const contract = JSON.parse(
    JSON.stringify(new PostgresContractSerializer().serializeContract(interpretSchemaText(schema))),
  );
  return {
    formatVersion: contract.formatVersion,
    models: contract.domain.namespaces.public.models,
    entries: contract.storage.namespaces.public.entries,
  };
}

function refusals(schema: string, binding = prisma7PostgresBinding) {
  const result = interpretSchemaTextResult(schema, binding);
  if (result.ok) throw new Error('The schema was read');
  return result.failure.diagnostics.map(({ code, message, span }) => ({
    code,
    message,
    line: span?.start.line,
  }));
}

function warnings(schema: string): readonly ContractSourceDiagnostic[] {
  const reported: ContractSourceDiagnostic[] = [];
  const result = interpretSchemaTextResult(
    schema,
    undefined,
    undefined,
    undefined,
    undefined,
    (warning) => reported.push(warning),
  );
  if (!result.ok) throw new Error(JSON.stringify(result.failure.diagnostics));
  return reported;
}

const view = (body: string) => `${datasource()}
view Totals {
  ${body}
}
`;

describe('the columns of a view', () => {
  it('states no parameter that Prisma 7 would only add when it creates a table', () => {
    const fields = `amount Decimal
  at     DateTime
  code   String   @db.Char
  bits   String   @db.Bit`;
    expect(read(view(fields)).entries.view.Totals.columns).toEqual({
      amount: {
        dataType: 'pg/numeric',
        codecId: 'pg/numeric-bignumber@1',
        many: false,
        nullable: false,
      },
      at: {
        dataType: 'pg/timestamp',
        codecId: 'pg/timestamp-date@1',
        many: false,
        nullable: false,
      },
      code: { dataType: 'pg/char', codecId: 'sql/char@1', many: false, nullable: false },
      bits: { dataType: 'pg/bit', codecId: 'pg/bit@1', many: false, nullable: false },
    });
  });

  it('gives a field the codec it has on a table', () => {
    const fields = `id String @id
  amount Decimal
  at     DateTime
  code   String   @db.Char
  bits   String   @db.Bit
  tags   String[]`;
    const codecs = (columns: Record<string, { codecId: string }>) =>
      Object.fromEntries(Object.entries(columns).map(([name, { codecId }]) => [name, codecId]));
    const onTable = read(`${datasource()}model Totals {\n  ${fields}\n}\n`).entries.table.Totals;
    const onView = read(view(fields.replace(' @id', ' @unique'))).entries.view.Totals;
    expect(codecs(onView.columns)).toEqual(codecs(onTable.columns));
  });

  it('keeps the parameters the schema writes', () => {
    const fields = `amount Decimal  @db.Decimal(10, 2)
  at     DateTime @db.Timestamptz(6)
  code   String   @db.VarChar(255)`;
    expect(read(view(fields)).entries.view.Totals.columns).toMatchObject({
      amount: { typeParams: { precision: 10, scale: 2 } },
      at: { typeParams: { precision: 6 } },
      code: { typeParams: { length: 255 } },
    });
  });

  it('leaves out what Prisma 7 creates nothing for: defaults and @updatedAt', () => {
    const plain = view('id Int @unique\n  done Boolean\n  at DateTime\n  key String\n  how String');
    const written = view(
      'id Int @unique @default(autoincrement())\n  done Boolean @default(false)\n  at DateTime @updatedAt\n  key String @default(uuid())\n  how String @default(dbgenerated("f()"))',
    );
    expect(read(written)).toEqual(read(plain));
  });

  it('leaves out @ignore and Unsupported fields, and every key that names one', () => {
    const fields = view(
      `region  String
  year    Int
  secret  Int @ignore
  search  Unsupported("tsvector")

  @@unique([region, year])
  @@unique([region, secret])
  @@unique([year, search])`,
    );
    const plain = view('region String\n  year Int\n\n  @@unique([region, year])');
    expect(read(fields)).toEqual(read(plain));
  });

  it('names the view and its columns with @@map, @map and @@schema', () => {
    const contract = interpretSchemaText(
      view('userId Int @unique @map("user_id")\n\n  @@map("totals")\n  @@schema("reports")'),
    );
    expect(contract.storage.namespaces['reports']?.entries['view']).toMatchObject({
      totals: {
        columns: { user_id: { dataType: 'pg/int4' } },
        uniqueKeys: [{ columns: ['user_id'] }],
        control: 'external',
      },
    });
  });

  it('stores a key once that is stated twice, as Prisma 7 accepts', () => {
    const fields =
      'a Int @unique\n  b Int\n\n  @@unique([a])\n  @@unique([a, b])\n  @@unique([b, a])';
    expect(read(view(fields)).entries.view.Totals.uniqueKeys).toEqual([
      { columns: ['a'] },
      { columns: ['a', 'b'] },
    ]);
  });

  it('leaves an @@ignore view out, and with it the need for a newer Prisma 8', () => {
    const user = 'model User {\n  id Int @id\n}\n';
    const ignored = `${datasource()}${user}view Totals {\n  id Int @unique\n\n  @@ignore\n}\n`;
    expect(read(ignored)).toEqual(read(`${datasource()}${user}`));
    expect(read(ignored).formatVersion).toBe(1);
  });
});

describe('a relation with a view on either side', () => {
  const schema = (optional: '' | '?', mode?: 'prisma') => `${datasource(mode)}
model Customer {
  id      Int     @id
  regionId String
  region  Region${optional} @relation(fields: [regionId], references: [code])
  totals  Totals?
  years   Year[]
}

view Totals {
  customerId Int       @unique
  customer   Customer${optional} @relation(fields: [customerId], references: [id])
}

view Year {
  customerId Int
  year       Int
  customer   Customer${optional} @relation(fields: [customerId], references: [id])
}

view Region {
  code      String     @unique
  customers Customer[]
}
`;

  it.each([
    { written: '?', nullable: true, formatVersion: '2' },
    { written: '', nullable: false, formatVersion: '2' },
  ] as const)(
    'has no foreign key and is optional as written: "$written"',
    ({ written, nullable }) => {
      const { models, entries } = read(schema(written));
      expect(entries.table.Customer).toMatchObject({ foreignKeys: [], indexes: [] });
      expect(models.Totals.relations.customer).toMatchObject({ cardinality: 'N:1', nullable });
      expect(models.Year.relations.customer).toMatchObject({ cardinality: 'N:1', nullable });
      expect(models.Customer.relations).toMatchObject({
        region: { cardinality: 'N:1', nullable },
        totals: { cardinality: '1:1', nullable: true },
        years: { cardinality: '1:N' },
      });
    },
  );

  it('leaves out onDelete, onUpdate and map, for which Prisma 7 creates nothing', () => {
    const written = schema('').replaceAll(
      'references: [id]',
      'references: [id], onDelete: SetNull, onUpdate: SetDefault, map: "totals_customer"',
    );
    expect(written).toContain('SetNull');
    expect(read(written)).toEqual(read(schema('')));
  });

  it('needs no warning without relationMode = "prisma", because Prisma 7 then does nothing for it', () => {
    expect(warnings(schema(''))).toEqual([]);
  });

  it('is named in the warning when the view has the fields and refers to a table', () => {
    const [warning, ...others] = warnings(schema('', 'prisma'));
    expect(others).toEqual([]);
    expect(warning?.code).toBe('PSL.PRISMA7_REFERENTIAL_ACTIONS_NOT_APPLIED');
    expect(warning?.message).toContain('Totals.customer');
    expect(warning?.message).toContain('Year.customer');
    expect(warning?.message).not.toContain('Customer.region');
  });

  it('gives no warning when every relation refers to a view', () => {
    const onlyToView = `${datasource('prisma')}
model Customer {
  id     Int    @id
  code   String
  region Region @relation(fields: [code], references: [code])
}

view Region {
  code      String     @unique
  customers Customer[]
}
`;
    expect(warnings(onlyToView)).toEqual([]);
  });

  it('is left out with @ignore, as is one to an @@ignore view', () => {
    const { models } = read(`${datasource()}
model Customer {
  id     Int     @id
  totals Totals? @ignore
  hidden Hidden? @ignore
}

view Totals {
  customerId Int      @unique
  customer   Customer @relation(fields: [customerId], references: [id]) @ignore
}

view Hidden {
  customerId Int      @unique
  customer   Customer @relation(fields: [customerId], references: [id])

  @@ignore
}
`);
    expect(Object.keys(models)).toEqual(['Customer', 'Totals']);
    expect(models.Customer.relations).toEqual({});
    expect(models.Totals.relations).toEqual({});
  });
});

describe('what a view is refused for', () => {
  it.each([
    { attribute: '@id', body: 'id Int @id', line: 6 },
    { attribute: '@@id', body: 'a Int\n  b Int\n  @@id([a, b])', line: 8 },
    { attribute: '@@index', body: 'a Int\n  @@index([a])', line: 7 },
  ])('$attribute, at the attribute', ({ attribute, body, line }) => {
    expect(refusals(view(body))).toEqual([
      {
        code: 'PSL.PRISMA7_VIEW_UNSUPPORTED',
        message: expect.stringContaining(`View "Totals" can't have ${attribute}.`),
        line,
      },
    ]);
  });

  it.each([
    { argument: 'map', body: 'a Int @unique(map: "k")', line: 6 },
    { argument: 'map', body: 'a Int\n  @@unique([a], map: "k")', line: 7 },
    { argument: 'sort', body: 'a Int @unique(sort: Desc)', line: 6 },
    { argument: 'sort', body: 'a Int\n  @@unique([a(sort: Desc)])', line: 7 },
  ])('$argument on a unique key', ({ argument, body, line }) => {
    expect(refusals(view(body))).toEqual([
      {
        code: 'PSL.PRISMA7_VIEW_UNSUPPORTED',
        message: expect.stringContaining(`can't have \`${argument}\` on a unique key`),
        line,
      },
    ]);
  });

  it('a unique key that names a field the view does not have', () => {
    expect(refusals(view('a Int\n  @@unique([b])'))).toEqual([
      {
        code: 'PSL.PRISMA7_INDEX_ARGUMENT_UNSUPPORTED',
        message: expect.stringContaining('View "Totals": a unique key names a field'),
        line: 7,
      },
    ]);
  });

  it('a relation that joins on an @ignore field, with an edit that says nothing of a foreign key', () => {
    const schema = `${datasource()}
model User {
  id     Int     @id
  totals Totals?
}

view Totals {
  total  Int
  userId Int  @unique @ignore
  user   User @relation(fields: [userId], references: [id])
}
`;
    const [refusal, ...others] = refusals(schema);
    expect(others).toEqual([]);
    expect(refusal?.code).toBe('PSL.PRISMA7_IGNORED_FIELD_REFERENCED');
    expect(refusal?.message).not.toContain('foreign key');
  });

  it.each(['', 'a Int @ignore', 'a Unsupported("tsvector")'])(
    'no field that Prisma can read: "%s"',
    (body) => {
      expect(refusals(view(body))).toEqual([
        {
          code: 'PSL.PRISMA7_VIEW_UNSUPPORTED',
          message: expect.stringContaining('View "Totals" has no field that Prisma can read'),
          line: 5,
        },
      ]);
    },
  );

  it('a target that does not support views, at the view and in the words of the target', () => {
    const binding = {
      ...prisma7PostgresBinding,
      createNamespace: (input: Parameters<typeof prisma7PostgresBinding.createNamespace>[0]) => {
        const [name] = Object.keys(input.entries['view'] ?? {});
        if (name === undefined) return prisma7PostgresBinding.createNamespace(input);
        throw structuredError('CONTRACT.ARGUMENT_INVALID', `No views yet: "${name}".`, {
          meta: { view: name },
        });
      },
    };
    expect(refusals(view('a Int\n\n  @@map("totals")'), binding as never)).toEqual([
      { code: 'PSL.PRISMA7_VIEW_UNSUPPORTED', message: 'No views yet: "totals".', line: 5 },
    ]);
  });

  it('the name of a table or of another view', () => {
    const schema = `${datasource()}
model User {
  id Int @id
}

view Totals {
  a Int

  @@map("User")
}
`;
    expect(refusals(schema)).toEqual([
      expect.objectContaining({ code: 'PSL.PRISMA7_TABLE_COLLISION', line: 5 }),
      expect.objectContaining({ code: 'PSL.PRISMA7_TABLE_COLLISION', line: 12 }),
    ]);
  });

  it('two declarations of one name, also as a model and a view', () => {
    const schema = `${datasource()}
model Totals {
  id Int @id
}

view Totals {
  a Int
}
`;
    expect(refusals(schema)).toEqual([
      expect.objectContaining({ code: 'PSL_DUPLICATE_DECLARATION' }),
    ]);
  });
});
